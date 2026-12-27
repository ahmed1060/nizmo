import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

/**
 * The routes for somebody's own devices, the same for the company's people and
 * for a client's in the portal (LATER_CHANGES_PLAN.md §7.76).
 */

const state = vi.hoisted(() => ({ token: null as Record<string, unknown> | null, turnOn: null as unknown, outcome: "SENT", tested: [] as any[], removed: [] as any[] }))
vi.mock("next-auth/jwt", () => ({ getToken: async () => state.token }))
vi.mock("@/lib/services/notice-device.service", () => ({
    NoticeDeviceService: {
        turnOn: async (who: any, from: unknown, device: unknown) => { if (state.turnOn instanceof Error) throw state.turnOn; return { id: "d1", who: who.id, from, device } },
        seen: async (who: any, from: unknown, endpoint: string) => ({ id: "d1", who: who.id, from, endpoint }),
        remove: async (who: any, id: string) => { state.removed.push([who.id, id]); return true },
        test: async (_who: unknown, id: string, message: unknown) => { state.tested.push([id, message]); return state.outcome },
    },
}))

const PERSON = { id: "u1", role: "EMPLOYEE", companyId: "c1", companyName: "Delta", companyNameAr: "دلتا" }
const SUPER_ADMIN = { id: "s1", role: "SUPER_ADMIN", companyId: null, companyName: "SHSD" }
const CLIENT = { id: "a1", role: "CLIENT_ACCOUNT", companyId: "c1", companyName: "Delta", companyNameAr: "دلتا" }
const as = (user: unknown) => ({ user }) as any
const req = (language = "ar") => new Request("https://nizmo.test/api/notice-devices", { method: "POST", headers: { cookie: `NEXT_LOCALE=${language}` } })
const one = { params: Promise.resolve({ id: "d1" }) }
const device = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } }
const routes = () => import("./notice-device-routes")

beforeEach(() => { Object.assign(state, { token: { sid: "s1", sessionVersion: 2 }, turnOn: null, outcome: "SENT", tested: [], removed: [] }) })

describe("a person's own devices", () => {
    it("are tied to the session in the browser's cookie, and to none without one", async () => {
        const { turnOnDevice } = await routes()
        const res = await turnOnDevice(req(), as(PERSON), device)
        expect((await res.json()).data).toEqual({ id: "d1", who: "u1", from: { sid: "s1", sessionVersion: 2 }, device: { endpoint: device.endpoint, p256dh: "p", auth: "a" } })
        state.token = {}
        expect((await turnOnDevice(req(), as(PERSON), device)).status).toBe(401)
    })

    it("are refused in words where they're off, or the browser isn't one that can", async () => {
        const { turnOnDevice } = await routes()
        state.turnOn = new Error("DEVICE_NOTICES_OFF")
        expect((await turnOnDevice(req(), as(PERSON), device)).status).toBe(403)
        state.turnOn = new Error("DEVICE_NOT_SUPPORTED")
        expect((await turnOnDevice(req(), as(PERSON), device)).status).toBe(400)
    })

    it("send one to try under their company's name, and a Super Admin's under Nizmo's", async () => {
        const { testDevice } = await routes()
        expect((await testDevice(req(), as(PERSON), null, one)).status).toBe(200)
        expect((await testDevice(req("en"), as(SUPER_ADMIN), null, one)).status).toBe(200)
        expect((await testDevice(req("en"), as(CLIENT), null, one)).status).toBe(200)
        expect((await testDevice(req("ar"), as(CLIENT), null, one)).status).toBe(200)
        expect(state.tested).toEqual([
            ["d1", { title: "دلتا", body: "تصل التنبيهات إلى هذا الجهاز.", language: "ar", page: "/dashboard/notification-settings" }],
            ["d1", { title: "Nizmo", body: "Notifications reach this device.", language: "en", page: "/dashboard/notification-settings" }],
            ["d1", { title: "Delta", body: "Notifications reach this device.", language: "en", page: "/portal/notification-preferences" }],
            ["d1", { title: "دلتا", body: "تصل التنبيهات إلى هذا الجهاز.", language: "ar", page: "/portal/notification-preferences" }],
        ])
        state.outcome = "INVALID_TOKEN"
        expect((await testDevice(req(), as(PERSON), null, one)).status).toBe(404)
        state.outcome = "FAILED"
        expect((await testDevice(req(), as(PERSON), null, one)).status).toBe(502)
    })

    it("are stopped as whoever is signed in", async () => {
        const { removeDevice } = await routes()
        expect((await removeDevice(req(), as(CLIENT), null, one)).status).toBe(200)
        expect(state.removed).toEqual([["a1", "d1"]])
    })
})

describe("the portal", () => {
    it("has the same routes, for a client's people alone", () => {
        for (const path of ["route.ts", "[id]/route.ts", "[id]/test/route.ts"]) {
            const [staff, portal] = ["app/api/notice-devices", "app/api/portal/notice-devices"].map(dir => readFileSync(`${dir}/${path}`, "utf8"))
            const verbs = (src: string) => [...src.matchAll(/export const (\w+) = withStandardHandler\((\w+)/g)].map(m => `${m[1]} ${m[2]}`)
            expect(verbs(portal)).toEqual(verbs(staff))
            expect(portal.match(/clientArea: true/g)).toHaveLength(verbs(portal).length)
            expect(staff).not.toContain("clientArea")
        }
    })

    it("offers nothing in a preview, where the device in hand isn't the client's", () => {
        expect(readFileSync("components/NotificationBell.tsx", "utf8")).toContain("const devices = readOnly ? null : portal ? '/api/portal/notice-devices' : '/api/notice-devices'")
    })
})
