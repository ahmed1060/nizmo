"use client"

import useSWR from "swr"
import { inNativeApp } from "@/lib/mobile/native"

/**
 * This browser's part in notifications on devices (LATER_CHANGES_PLAN.md
 * §7.76): whether it can take them, whether it has them on, and turning them
 * on and off. public/sw.js shows them.
 */

export type DeviceSupport =
    | "ok"
    /** Refused to the site in the browser's own settings, where alone it can be allowed again. */
    | "blocked"
    /** An iPhone or iPad's browser: only a site added to the home screen may. */
    | "add-to-home"
    /** The check-in app, which has its own. */
    | "app"
    | "unsupported"

type Browser = {
    userAgent: string
    /** How many fingers its screen takes: an iPad says it's a Mac. */
    touchPoints: number
    /** Opened from its icon on a home screen. */
    standalone: boolean
    nativeApp: boolean
    /** Has what sending to it takes: a service worker, push and notifications. */
    capable: boolean
    permission: NotificationPermission | null
}

export function supportOf({ userAgent, touchPoints, standalone, nativeApp, capable, permission }: Browser): DeviceSupport {
    if (nativeApp) return "app"
    const apple = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)
    if (!capable) return apple && !standalone ? "add-to-home" : "unsupported"
    return permission === "denied" ? "blocked" : "ok"
}

export function deviceSupport(): DeviceSupport {
    const capable = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
    return supportOf({
        userAgent: navigator.userAgent,
        touchPoints: navigator.maxTouchPoints ?? 0,
        standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true,
        nativeApp: inNativeApp(),
        capable,
        permission: capable ? Notification.permission : null,
    })
}

const subscriptionHere = async () => (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription() ?? null

const send = (url: string, method: string, body?: unknown) =>
    fetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })

export type ThisDevice = { support: DeviceSupport; id: string | null }

/** Whether it's on here, for whoever is signed in. Asking also says the device is still in use. */
export async function thisDevice(api: string): Promise<ThisDevice> {
    const support = deviceSupport()
    if (support !== "ok") return { support, id: null }
    const subscription = await subscriptionHere()
    if (!subscription) return { support, id: null }
    const res = await send(api, "PUT", { endpoint: subscription.endpoint })
    if (!res.ok) throw new Error("The device couldn't be asked about")
    const { data } = await res.json()
    return { support, id: data.device?.id ?? null }
}

/** The key as the browser takes it. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
    const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"))
    return Uint8Array.from(raw, c => c.charCodeAt(0))
}

const sameKey = (kept: ArrayBuffer | null | undefined, key: Uint8Array) => {
    if (!kept) return false
    const bytes = new Uint8Array(kept)
    return bytes.length === key.length && bytes.every((b, i) => b === key[i])
}

/**
 * Turns it on here: null once it's on, or what stopped it. Called straight
 * from the press, as a browser asks for permission only then.
 */
export async function turnOnHere(api: string, publicKey: string): Promise<{ id: string } | "refused" | "failed"> {
    try {
        if (await Notification.requestPermission() !== "granted") return "refused"
        await navigator.serviceWorker.register("/sw.js", { scope: "/" })
        const { pushManager } = await navigator.serviceWorker.ready
        const key = keyBytes(publicKey)
        let subscription = await pushManager.getSubscription()
        // Made for a key the server no longer has: nothing sent would arrive.
        if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
            await subscription.unsubscribe()
            subscription = null
        }
        subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
        const { endpoint, keys } = subscription.toJSON()
        const res = await send(api, "POST", { endpoint, keys })
        return res.ok ? { id: (await res.json()).data.id } : "failed"
    } catch {
        return "failed"
    }
}

/** Off here: forgotten by the server first, then by the browser. False where the server wasn't reached. */
export async function turnOffHere(api: string, id: string): Promise<boolean> {
    const res = await send(`${api}/${encodeURIComponent(id)}`, "DELETE").catch(() => null)
    if (!res?.ok) return false
    await (await subscriptionHere().catch(() => null))?.unsubscribe().catch(() => undefined)
    return true
}

/** Takes away the ones shown on this device whose notices have all been read, in the bell or on another device. */
export async function clearRead(notices: readonly { id: string; read: boolean }[]): Promise<void> {
    if (!("serviceWorker" in navigator)) return
    const read = new Set(notices.filter(n => n.read).map(n => n.id))
    if (read.size === 0) return
    const shown = await (await navigator.serviceWorker.getRegistration("/"))?.getNotifications?.() ?? []
    for (const notification of shown) {
        const about: unknown = notification.data?.notices
        if (Array.isArray(about) && about.length > 0 && about.every(id => read.has(id))) notification.close()
    }
}

/** This browser's own answer, shared by the bell and the settings page: asked once a page load. Null `api`: not asked. */
export function useThisDevice(api: string | null) {
    return useSWR<ThisDevice>(api && [api, "this-device"], () => thisDevice(api!), { revalidateOnReconnect: false })
}
