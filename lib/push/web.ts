import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto"
import { PRODUCTION_ORIGIN } from "@/lib/app-origin"
import type { PushOutcome } from "./fcm"

/**
 * Notifications to browsers, through each browser's own push service
 * (LATER_CHANGES_PLAN.md §7.76): Web Push (RFC 8030), its message encrypted
 * for that one browser (RFC 8291) and signed as ours (VAPID, RFC 8292).
 *
 * Set up by VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, one pair made once;
 * without both nothing is sent. No SDK, as for the two phone services.
 */

export type WebPushAccount = { publicKey: string; key: KeyObject }
/** A browser's subscription, as it gave it. */
export type WebPushDevice = { endpoint: string; p256dh: string; auth: string }

const P256_POINT = 65
const base64url = (data: Buffer | string) => Buffer.from(data).toString("base64url")

/** The pair, or null where it isn't set, or isn't a pair: a mismatch would be refused by every service. */
export function webPushAccount(env: Record<string, string | undefined> = process.env): WebPushAccount | null {
    const publicKey = env.VAPID_PUBLIC_KEY?.trim(), privateKey = env.VAPID_PRIVATE_KEY?.trim()
    if (!publicKey || !privateKey) return null
    try {
        const ecdh = createECDH("prime256v1")
        ecdh.setPrivateKey(Buffer.from(privateKey, "base64url"))
        const point = ecdh.getPublicKey()
        if (base64url(point) !== publicKey) return null
        const key = createPrivateKey({
            format: "jwk",
            key: { kty: "EC", crv: "P-256", d: base64url(Buffer.from(privateKey, "base64url")), x: base64url(point.subarray(1, 33)), y: base64url(point.subarray(33)) },
        })
        return { publicKey, key }
    } catch {
        return null
    }
}

/**
 * The browsers' push services: Chrome and those built on it, Safari, Edge on
 * Windows, and Firefox. The address comes from the browser, so from whoever
 * holds the session: any other host is refused, or the server could be sent
 * to call an address of somebody's choosing.
 */
const HOSTS = new Set(["fcm.googleapis.com", "jmt17.google.com", "updates.push.services.mozilla.com"])
const HOSTS_UNDER = [".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com"]

export function isPushService(endpoint: string): boolean {
    try {
        const url = new URL(endpoint)
        if (url.protocol !== "https:" || url.port || url.username || url.password) return false
        return HOSTS.has(url.hostname) || HOSTS_UNDER.some(end => url.hostname.endsWith(end))
    } catch {
        return false
    }
}

/** A browser's two keys: a point on the curve, and 16 bytes. */
export function arePushKeys({ p256dh, auth }: Pick<WebPushDevice, "p256dh" | "auth">): boolean {
    const point = Buffer.from(p256dh, "base64url")
    return point.length === P256_POINT && point[0] === 4 && Buffer.from(auth, "base64url").length === 16
}

const hmac = (key: Buffer, ...data: (Buffer | string)[]) => {
    const h = createHmac("sha256", key)
    for (const part of data) h.update(part)
    return h.digest()
}

/** The message as only that browser can read it (RFC 8291, aes128gcm). `from` is for the RFC's own example, in the test. */
export function encryptFor(device: Pick<WebPushDevice, "p256dh" | "auth">, message: string, from?: { privateKey: Buffer; salt: Buffer }): Buffer {
    const theirs = Buffer.from(device.p256dh, "base64url")
    const ecdh = createECDH("prime256v1")
    if (from) ecdh.setPrivateKey(from.privateKey)
    else ecdh.generateKeys()
    const ours = ecdh.getPublicKey()
    const salt = from?.salt ?? randomBytes(16)

    const shared = hmac(Buffer.from(device.auth, "base64url"), ecdh.computeSecret(theirs))
    const secret = hmac(shared, "WebPush: info\0", theirs, ours, "\x01")
    const pseudoRandom = hmac(salt, secret)
    const key = hmac(pseudoRandom, "Content-Encoding: aes128gcm\0\x01").subarray(0, 16)
    const nonce = hmac(pseudoRandom, "Content-Encoding: nonce\0\x01").subarray(0, 12)

    const cipher = createCipheriv("aes-128-gcm", key, nonce)
    // One record, its end marked by the 2.
    const sealed = Buffer.concat([cipher.update(message, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
    const recordSize = Buffer.alloc(4)
    recordSize.writeUInt32BE(4096)
    return Buffer.concat([salt, recordSize, Buffer.from([ours.length]), ours, sealed])
}

/** Says the message is ours, to that one service, for the next twelve hours. */
function vapid(account: WebPushAccount, endpoint: string, now: number): string {
    const head = base64url(JSON.stringify({ typ: "JWT", alg: "ES256" }))
    const claims = base64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: PRODUCTION_ORIGIN }))
    const signature = base64url(sign("sha256", Buffer.from(`${head}.${claims}`), { key: account.key, dsaEncoding: "ieee-p1363" }))
    return `vapid t=${head}.${claims}.${signature}, k=${account.publicKey}`
}

/**
 * Sends one message to one browser. A subscription the browser gave up says
 * so, to be forgotten. `keepFor` is how long the service holds it for a
 * device that's off, in seconds.
 */
export async function sendWebPush(account: WebPushAccount, device: WebPushDevice, message: object, keepFor: number, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<PushOutcome> {
    if (!isPushService(device.endpoint) || !arePushKeys(device)) return "INVALID_TOKEN"
    try {
        const res = await fetchImpl(device.endpoint, {
            method: "POST",
            headers: {
                Authorization: vapid(account, device.endpoint, now),
                "Content-Encoding": "aes128gcm",
                "Content-Type": "application/octet-stream",
                TTL: String(keepFor),
                Urgency: "high",
            },
            body: new Uint8Array(encryptFor(device, JSON.stringify(message))),
            // Never followed to an address that wasn't checked.
            redirect: "manual",
            signal: AbortSignal.timeout(10_000),
        })
        if (res.ok) return "SENT"
        // Only the service's word that it's gone. Any other refusal is our
        // setup or its trouble, and mustn't forget everybody's devices.
        return res.status === 404 || res.status === 410 ? "INVALID_TOKEN" : "FAILED"
    } catch {
        return "FAILED"
    }
}
