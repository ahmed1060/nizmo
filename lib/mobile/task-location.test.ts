import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { attestedText, taskLocationChallenge } from "@/lib/attendance/signed-text"
import { checkInDevice, type CheckInDevice } from "./native"
import { taskLocationSigns } from "./task-location"

/**
 * What the app says of a task's location (LATER_CHANGES_PLAN.md §7.83): the
 * phone's own word and the proof over that very reading, and never anything
 * that stops a location or asks its sender a question.
 */
const READING = { latitude: 30.0444, longitude: 31.2357, accuracy: 12.5 }
const NONCE = "a-one-time-number-from-the-server"
const SOON = { mark: 20, proof: 20 }

function phone(over: Partial<CheckInDevice> = {}) {
    const asked: string[] = []
    const device: CheckInDevice = {
        platform: "ANDROID",
        info: async () => ({ model: "m", appVersion: "1", pushReady: false }),
        publicKey: async () => null,
        createKey: async () => "",
        sign: async () => "",
        mayLocate: async () => true,
        location: async () => { asked.push("location"); return { latitude: 1, longitude: 2, accuracyMeters: 3, mocked: false } },
        attestation: async (text, purpose) => { asked.push(`${purpose} ${text}`); return "token" },
        ...over,
    }
    return { device, asked }
}
const number = (nonce: string | null = NONCE) => {
    const urls: string[] = []
    return { urls, post: async (url: string) => { urls.push(url); return { nonce } } }
}

describe("a task's location from the app", () => {
    it("says the phone's own word, simulated or not, and proves that very reading for that task", async () => {
        for (const mocked of [true, false]) {
            const { device, asked } = phone({ location: async () => ({ latitude: 1, longitude: 2, accuracyMeters: 3, mocked }) })
            const { post, urls } = number()
            const signs = await taskLocationSigns("t1", post, device, "ANDROID")!.signs(READING)
            expect(signs).toEqual({ platform: "ANDROID", mocked, nonce: NONCE, token: "token" })
            expect(urls).toEqual(["/api/tasks/t1/location-proof"])
            expect(asked).toEqual([`CHECK_IN ${attestedText("TASK_LOCATION", taskLocationChallenge({ nonce: NONCE, taskId: "t1", ...READING, mocked }))}`])
        }
    })

    it("asks the phone once, from the first reading on", async () => {
        const { device, asked } = phone()
        const { post, urls } = number()
        const signs = taskLocationSigns("t1", post, device, "ANDROID")!
        expect(asked).toEqual([])
        expect(urls).toEqual([])
        signs.begin()
        signs.begin()
        await signs.signs(READING)
        expect(asked.filter(a => a === "location")).toHaveLength(1)
        expect(urls).toHaveLength(1)
    })

    it("asks neither Google nor Apple while the check is off, and still says the phone's word", async () => {
        const { device, asked } = phone()
        expect(await taskLocationSigns("t1", number(null).post, device, "ANDROID")!.signs(READING)).toEqual({ platform: "ANDROID", mocked: false })
        expect(asked).toEqual(["location"])
    })

    it("never asks the person: with only an approximate location allowed, the phone's word is left out", async () => {
        const { device, asked } = phone({ mayLocate: async () => false })
        expect(await taskLocationSigns("t1", number().post, device, "ANDROID")!.signs(READING)).toMatchObject({ mocked: null, token: "token" })
        expect(asked).not.toContain("location")
    })

    it("goes without whatever fails or takes too long", async () => {
        const never = () => new Promise<never>(() => {})
        const failing = async () => { throw new Error("no") }
        const from = (over: Partial<CheckInDevice>, post: () => Promise<unknown> = number().post as never) =>
            taskLocationSigns("t1", post, phone(over).device, "ANDROID", SOON)!.signs(READING)
        expect(await from({ location: failing })).toMatchObject({ mocked: null, token: "token" })
        expect(await from({ location: never })).toMatchObject({ mocked: null, token: "token" })
        expect(await from({ attestation: never })).toEqual({ platform: "ANDROID", mocked: false })
        expect(await from({ attestation: async () => null })).toEqual({ platform: "ANDROID", mocked: false, nonce: NONCE })
        expect(await from({ publicKey: failing })).toMatchObject({ token: "token" })
        expect(await from({}, failing)).toEqual({ platform: "ANDROID", mocked: false })
        expect(await from({}, never)).toEqual({ platform: "ANDROID", mocked: false })
    })

    it("names the phone's key where it has one, as an iPhone's proof is checked with it", async () => {
        const signs = await taskLocationSigns("t1", number().post, phone({ platform: "IOS", publicKey: async () => "AAAA" }).device, "IOS")!.signs(READING)
        expect(signs.keyFingerprint).toMatch(/^[0-9a-f]{64}$/)
    })

    it("from a build before the plugin says only which app it is, and a browser says nothing", async () => {
        const { post, urls } = number()
        expect(await taskLocationSigns("t1", post, null, "IOS")!.signs(READING)).toEqual({ platform: "IOS", mocked: null })
        expect(taskLocationSigns("t1", post, null, null)).toBeNull()
        expect(urls).toEqual([])
    })
})

describe("the task page", () => {
    const page = readFileSync("app/(dashboard)/dashboard/tasks/[id]/client.tsx", "utf8")

    it("still sends its own best reading, and asks the phone only once it has a first one", () => {
        expect(page).toContain("(pos) => {\n                phone?.begin()")
        expect(page).toContain("const { latitude, longitude, accuracy } = pos.coords")
        expect(page).toContain("const locationString = JSON.stringify({ latitude, longitude, accuracy, address: locationName })")
    })

    it("shows its sender nothing of what the phone said", () => {
        expect(page).not.toMatch(/mocked|\bsaid\b.*(showToast|setLocationStatus)/)
    })
})

describe("whether the phone may be asked without a question", () => {
    afterEach(() => vi.unstubAllGlobals())
    const inApp = (platform: string, plugin: Record<string, unknown>) =>
        vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { NizmoCheckIn: plugin } } })

    it("on Android, only with the precise location allowed already", async () => {
        for (const [location, may] of [["granted", true], ["prompt", false], ["denied", false]] as const) {
            inApp("android", { checkPermissions: async () => ({ location }) })
            expect(await checkInDevice()!.mayLocate(), location).toBe(may)
        }
        inApp("android", {})
        expect(await checkInDevice()!.mayLocate()).toBe(false)
        inApp("android", { checkPermissions: async () => { throw new Error("no") } })
        expect(await checkInDevice()!.mayLocate()).toBe(false)
    })

    it("on iPhone, once the page has its reading", async () => {
        inApp("ios", {})
        expect(await checkInDevice()!.mayLocate()).toBe(true)
    })
})
