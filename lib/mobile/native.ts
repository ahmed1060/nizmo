/**
 * The phone, as the check-in screen sees it (ATTENDANCE_PLAN.md §9.1).
 *
 * The Nizmo app is Capacitor around this website. Inside it, Capacitor puts
 * a bridge on window, and the app's own plugin, NizmoCheckIn (mobile/), does
 * what a web page can't: a key held in the phone's secure hardware, a
 * location fix that says whether it was simulated, and proof the request
 * came from our app. In an ordinary browser there is no bridge, and
 * the screen says to use the app.
 */

export type Platform = "ANDROID" | "IOS"

export type Fix = { latitude: number; longitude: number; accuracyMeters: number; mocked: boolean }

/** What the screen needs from the phone. */
export interface CheckInDevice {
    platform: Platform
    /** pushReady: false when this build can't take pushes at all (Android without Firebase), so none is asked for. */
    info(): Promise<{ model: string | null; appVersion: string | null; pushReady: boolean }>
    /** The public half of this phone's key, SubjectPublicKeyInfo DER in base64, or null when it has none yet. */
    publicKey(): Promise<string | null>
    /** Makes a new key in the secure hardware, replacing any before it, and gives its public half. */
    createKey(): Promise<string>
    /** Signs the text with the key; a DER ECDSA signature in base64. */
    sign(text: string): Promise<string>
    /** A fresh location fix; refuses when the person declines location. */
    location(): Promise<Fix>
    /**
     * Proof the request came from our genuine app (§9.4), over this text
     * (attestedText): a Play Integrity token on Android; App Attest on iOS,
     * the key's attestation when registering and an assertion when checking
     * in. Null when the phone can't give one; the server says what follows.
     */
    attestation(text: string, purpose: "REGISTER" | "CHECK_IN"): Promise<string | null>
    /**
     * Whether the app may already read the phone's precise location, without
     * asking the person anything: location() asks when it may not.
     */
    mayLocate(): Promise<boolean>
}

/** The plugin's methods as the native code exposes them (mobile/README.md). */
type NativePlugin = {
    getInfo(): Promise<{ platform: string; model?: string | null; appVersion?: string | null; pushReady?: boolean }>
    getPublicKey(): Promise<{ publicKey?: string | null }>
    createKey(): Promise<{ publicKey: string }>
    sign(options: { text: string }): Promise<{ signature: string }>
    getLocation(): Promise<{ latitude: number; longitude: number; accuracy: number; mocked: boolean }>
    requestAttestation(options: { text: string; purpose: "REGISTER" | "CHECK_IN" }): Promise<{ token?: string | null }>
    /** Capacitor's own, on every Android plugin that names its permissions: granted only when all of them are. */
    checkPermissions?(): Promise<{ location?: string }>
}

type CapacitorGlobal = {
    isNativePlatform?: () => boolean
    getPlatform?: () => string
    Plugins?: Record<string, unknown>
}

function capacitor(): CapacitorGlobal | null {
    if (typeof window === "undefined") return null
    return ((window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor) ?? null
}

/** Whether this page is running inside the Nizmo app with its check-in plugin. */
export function inNativeApp(): boolean {
    const cap = capacitor()
    return !!cap?.isNativePlatform?.() && !!cap.Plugins?.NizmoCheckIn
}

/** An iPhone or an iPad, which says it's a Mac but takes more than one finger. */
export const isAppleTouch = (userAgent: string, touchPoints: number): boolean =>
    /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)

/** Whether this is the site opened from its icon on an iPhone's or an iPad's home screen. */
export const onAppleHomeScreen = (): boolean =>
    isAppleTouch(navigator.userAgent, navigator.maxTouchPoints ?? 0)
    && ((navigator as { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches)

/** Whether it's the app on an iPhone or an iPad, a build from before the check-in plugin included. */
export function inIphoneApp(): boolean {
    const cap = capacitor()
    return !!cap?.isNativePlatform?.() && cap.getPlatform?.() === "ios"
}

/** Which of the two apps this page is in, a build from before the check-in plugin included; null in a browser. */
export function appPlatform(): Platform | null {
    const cap = capacitor()
    if (!cap?.isNativePlatform?.()) return null
    return cap.getPlatform?.() === "ios" ? "IOS" : "ANDROID"
}

/** The phone, inside the app; null in a browser. */
export function checkInDevice(): CheckInDevice | null {
    if (!inNativeApp()) return null
    const cap = capacitor()!
    const plugin = cap.Plugins!.NizmoCheckIn as NativePlugin
    const platform: Platform = cap.getPlatform?.() === "ios" ? "IOS" : "ANDROID"
    return {
        platform,
        info: async () => {
            const i = await plugin.getInfo()
            return { model: i.model?.slice(0, 80) || null, appVersion: i.appVersion?.slice(0, 40) || null, pushReady: i.pushReady !== false }
        },
        publicKey: async () => (await plugin.getPublicKey()).publicKey ?? null,
        createKey: async () => (await plugin.createKey()).publicKey,
        sign: async text => (await plugin.sign({ text })).signature,
        location: async () => {
            const l = await plugin.getLocation()
            return { latitude: l.latitude, longitude: l.longitude, accuracyMeters: l.accuracy, mocked: !!l.mocked }
        },
        attestation: async (text, purpose) => {
            try {
                return (await plugin.requestAttestation({ text, purpose })).token ?? null
            } catch {
                // Not proving it is not a failure here: the server flags or refuses, and says why.
                return null
            }
        },
        mayLocate: async () => {
            // An iPhone's question is the same for the page and the plugin: once the page has a reading, it's answered.
            if (platform === "IOS") return true
            // Android's plugin wants the precise location: a person who allowed only the approximate one would be asked again.
            try {
                return (await plugin.checkPermissions?.())?.location === "granted"
            } catch {
                return false
            }
        },
    }
}
