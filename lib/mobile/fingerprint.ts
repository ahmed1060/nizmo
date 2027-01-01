import type { CheckInDevice } from "./native"

/**
 * How the server names a phone: by its key. Apart from the check-in's own
 * steps, so a page that only names the phone doesn't load those.
 */

/** The key's fingerprint as the server writes it: SHA-256 of the DER, in hex. */
export async function fingerprintOf(publicKeyBase64: string): Promise<string> {
    const der = Uint8Array.from(atob(publicKeyBase64), c => c.charCodeAt(0))
    const digest = await crypto.subtle.digest("SHA-256", der)
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("")
}

/** This phone's key fingerprint, or null when it has no key yet. */
export async function deviceFingerprint(device: CheckInDevice): Promise<string | null> {
    const key = await device.publicKey()
    return key ? fingerprintOf(key) : null
}
