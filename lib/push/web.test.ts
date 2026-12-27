import { describe, expect, it } from "vitest"
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from "node:crypto"
import { arePushKeys, encryptFor, isPushService, sendWebPush, webPushAccount } from "./web"

const b64 = (data: Buffer) => data.toString("base64url")
const pair = () => { const e = createECDH("prime256v1"); e.generateKeys(); return { publicKey: b64(e.getPublicKey()), privateKey: b64(e.getPrivateKey()), ecdh: e } }
const ours = pair()
const env = { VAPID_PUBLIC_KEY: ours.publicKey, VAPID_PRIVATE_KEY: ours.privateKey }
const browser = pair()
const auth = randomBytes(16)
const device = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: browser.publicKey, auth: b64(auth) }

/** What the browser does with it. */
function open(body: Buffer): string {
    const h = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest()
    const salt = body.subarray(0, 16), sender = body.subarray(21, 86), sealed = body.subarray(86)
    const shared = h(auth, browser.ecdh.computeSecret(sender))
    const secret = h(shared, Buffer.concat([Buffer.from("WebPush: info\0"), browser.ecdh.getPublicKey(), sender, Buffer.from([1])]))
    const prk = h(salt, secret)
    const d = createDecipheriv("aes-128-gcm", h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12))
    d.setAuthTag(sealed.subarray(-16))
    const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()])
    expect(plain.at(-1)).toBe(2)
    return plain.subarray(0, -1).toString("utf8")
}

describe("a message to a browser", () => {
    it("is encrypted as the standard's own example is (RFC 8291, section 5)", () => {
        const body = encryptFor(
            { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
            "When I grow up, I want to be a watermelon",
            { privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"), salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url") },
        )
        expect(b64(body)).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
    })

    it("goes to its service signed as ours, and only that browser can read it", async () => {
        let call: { url: string; init: RequestInit } | undefined
        const fakeFetch = (async (url: string, init: RequestInit) => { call = { url, init }; return new Response(null, { status: 201 }) }) as typeof fetch
        const now = Date.UTC(2026, 11, 24)
        expect(await sendWebPush(webPushAccount(env)!, device, { body: "أُسندت إليك مهمة جديدة." }, 60, fakeFetch, now)).toBe("SENT")
        expect(call!.url).toBe(device.endpoint)
        expect(call!.init.redirect).toBe("manual")
        const headers = call!.init.headers as Record<string, string>
        expect(headers).toMatchObject({ TTL: "60", "Content-Encoding": "aes128gcm" })
        expect(JSON.parse(open(Buffer.from(call!.init.body as Uint8Array)))).toEqual({ body: "أُسندت إليك مهمة جديدة." })

        const [, token, key] = headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/)!
        expect(key).toBe(ours.publicKey)
        const [head, claims, signature] = token.split(".")
        expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: now / 1000 + 43_200, sub: "https://nizmo.vercel.app" })
        const point = Buffer.from(ours.publicKey, "base64url")
        const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } })
        expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true)
    })

    it("tells a subscription that's gone from one that failed", async () => {
        const answered = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch
        const account = webPushAccount(env)!
        for (const [status, outcome] of [[404, "INVALID_TOKEN"], [410, "INVALID_TOKEN"], [400, "FAILED"], [403, "FAILED"], [429, "FAILED"], [500, "FAILED"], [302, "FAILED"]] as const) {
            expect(await sendWebPush(account, device, {}, 60, answered(status)), String(status)).toBe(outcome)
        }
        expect(await sendWebPush(account, device, {}, 60, (async () => { throw new Error("no network") }) as unknown as typeof fetch)).toBe("FAILED")
    })
})

describe("where it may be sent", () => {
    it("is the browsers' own services, over https", () => {
        for (const url of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/a", "https://wns2-par02p.notify.windows.com/w/?token=a", "https://updates.push.services.mozilla.com/wpush/v2/a"]) expect(isPushService(url), url).toBe(true)
    })

    it("is nowhere else, however like one it looks", async () => {
        const called: string[] = []
        const fakeFetch = (async (url: string) => { called.push(url); return new Response(null, { status: 201 }) }) as unknown as typeof fetch
        for (const endpoint of [
            "http://fcm.googleapis.com/a", "https://fcm.googleapis.com.example.com/a", "https://example.com/fcm.googleapis.com", "https://push.apple.com.example.com/", "https://evilpush.apple.com/",
            "https://fcm.googleapis.com:8443/a", "https://a@fcm.googleapis.com/", "https://127.0.0.1/", "https://localhost/", "nonsense",
        ]) {
            expect(isPushService(endpoint), endpoint).toBe(false)
            expect(await sendWebPush(webPushAccount(env)!, { ...device, endpoint }, {}, 60, fakeFetch)).toBe("INVALID_TOKEN")
        }
        expect(called).toEqual([])
    })
})

describe("the two keys", () => {
    it("are both needed, and a pair", () => {
        expect(webPushAccount(env)?.publicKey).toBe(ours.publicKey)
        expect(webPushAccount({})).toBeNull()
        expect(webPushAccount({ VAPID_PUBLIC_KEY: ours.publicKey })).toBeNull()
        expect(webPushAccount({ ...env, VAPID_PUBLIC_KEY: pair().publicKey })).toBeNull()
        expect(webPushAccount({ ...env, VAPID_PRIVATE_KEY: "nonsense" })).toBeNull()
    })

    it("of a browser are checked before they're kept", () => {
        expect(arePushKeys(device)).toBe(true)
        expect(arePushKeys({ ...device, auth: "short" })).toBe(false)
        expect(arePushKeys({ ...device, p256dh: b64(randomBytes(65)).replace(/^./, "A") })).toBe(false)
    })
})
