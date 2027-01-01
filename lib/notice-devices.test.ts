import { beforeEach, describe, expect, it, vi } from "vitest"
import { createECDH, randomBytes } from "node:crypto"

/**
 * Turning notifications on for a device, what somebody chose for theirs, and
 * how it ends (LATER_CHANGES_PLAN.md §7.76): each only ever the signed-in
 * person's own.
 */

type Row = Record<string, any>
const db = vi.hoisted(() => ({ devices: [] as Row[], choices: [] as Row[], companies: {} as Record<string, { deviceNoticesOn: boolean; payslipsVisible?: boolean }>, next: 1 }))
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, v]) =>
    v && typeof v === "object" && "not" in v ? row[k] !== v.not : v && typeof v === "object" && "in" in v ? v.in.includes(row[k]) : row[k] === v)

vi.mock("@/lib/prisma", () => ({
    prisma: {
        company: { findUnique: async ({ where }: Row) => db.companies[where.id] ?? null },
        noticeDevice: {
            findMany: async ({ where, skip = 0 }: Row) => db.devices.filter(d => matches(d, where)).sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(skip),
            findFirst: async ({ where }: Row) => db.devices.find(d => matches(d, where)) ?? null,
            upsert: async ({ where, create, update }: Row) => {
                const kept = db.devices.find(d => matches(d, where))
                if (kept) return Object.assign(kept, update)
                const row = { id: `d${db.next++}`, ...create }
                db.devices.push(row)
                return row
            },
            updateMany: async ({ where, data }: Row) => {
                const hit = db.devices.filter(d => matches(d, where))
                hit.forEach(d => Object.assign(d, data))
                return { count: hit.length }
            },
            deleteMany: async ({ where }: Row) => {
                const before = db.devices.length
                db.devices = db.devices.filter(d => !matches(d, where))
                return { count: before - db.devices.length }
            },
        },
        noticeChoice: {
            findFirst: async ({ where }: Row) => db.choices.find(c => matches(c, where)) ?? null,
            upsert: async ({ where, create, update }: Row) => {
                const kept = db.choices.find(c => matches(c, where))
                if (kept) return Object.assign(kept, update)
                db.choices.push(create)
                return create
            },
        },
    },
}))

const browser = (n: number) => {
    const pair = createECDH("prime256v1")
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: pair.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") }
}
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
const user = { id: "u1", role: "EMPLOYEE", companyId: "c1" }
const other = { id: "u2", role: "EMPLOYEE", companyId: "c1" }
const admin = { id: "s1", role: "SUPER_ADMIN", companyId: null }
const client = { id: "a1", role: "CLIENT_ACCOUNT", companyId: "c1" }
const session = { sid: "sid-1", sessionVersion: 3 }
const service = async () => (await import("./services/notice-device.service")).NoticeDeviceService

beforeEach(() => {
    db.devices = []; db.choices = []; db.next = 1
    db.companies = { c1: { deviceNoticesOn: true }, c2: { deviceNoticesOn: false } }
    const pair = createECDH("prime256v1")
    vi.stubEnv("VAPID_PUBLIC_KEY", pair.generateKeys().toString("base64url"))
    vi.stubEnv("VAPID_PRIVATE_KEY", pair.getPrivateKey().toString("base64url"))
})

describe("notifications on somebody's devices", () => {
    it("are offered where the company turned them on, and to a Super Admin", async () => {
        const s = await service()
        expect(await s.offered(user)).toBe(true)
        expect(await s.offered(client)).toBe(true)
        expect(await s.offered(admin)).toBe(true)
        expect(await s.offered({ ...user, companyId: "c2" })).toBe(false)
        expect(await s.settings({ ...user, companyId: "c2" })).toEqual({ offered: false })
    })

    it("aren't offered to anyone before the server has its keys", async () => {
        vi.stubEnv("VAPID_PRIVATE_KEY", "")
        const s = await service()
        expect(await s.offered(user)).toBe(false)
        expect(await s.offered(admin)).toBe(false)
    })

    it("turn on for the browser's session, and show on their settings without the address", async () => {
        const s = await service()
        const { id } = await s.turnOn(user, session, browser(1), CHROME)
        expect(db.devices).toHaveLength(1)
        expect(db.devices[0]).toMatchObject({ userId: "u1", superAdminId: null, clientAccountId: null, sid: "sid-1", sessionVersion: 3, label: "Chrome on Windows" })
        const settings = await s.settings(user) as Row
        expect(settings.devices.map((d: Row) => d.id)).toEqual([id])
        expect(settings.choices).toMatchObject({ kindsOff: [], quietOn: true, quietFrom: 1320, quietTo: 480 })
        expect((await s.settings(other) as Row).devices).toEqual([])
    })

    it("offer a kind for payslips only where the company shows its employees theirs (§7.85)", async () => {
        const s = await service()
        expect((await s.settings(user) as Row).payslips).toBe(false)
        db.companies.c1 = { deviceNoticesOn: true, payslipsVisible: true }
        expect((await s.settings(user) as Row).payslips).toBe(true)
        expect((await s.settings(admin) as Row).payslips).toBe(false)
    })

    it("belong to a Super Admin still while they preview a role", async () => {
        const s = await service()
        await s.turnOn({ id: "s1", role: "EMPLOYEE", preview: { roleId: "r1" }, companyId: "c1" }, session, browser(1), CHROME)
        expect(db.devices[0]).toMatchObject({ userId: null, superAdminId: "s1" })
    })

    it("move to whoever turns them on next in the same browser", async () => {
        const s = await service()
        await s.turnOn(user, session, browser(1), CHROME)
        await s.turnOn(client, { sid: "sid-2", sessionVersion: 0 }, browser(1), CHROME)
        expect(db.devices).toHaveLength(1)
        expect(db.devices[0]).toMatchObject({ userId: null, clientAccountId: "a1", sid: "sid-2" })
    })

    it("aren't taken where they're off, or for an address that isn't a browser's service", async () => {
        const s = await service()
        await expect(s.turnOn({ ...user, companyId: "c2" }, session, browser(1), CHROME)).rejects.toThrow("DEVICE_NOTICES_OFF")
        await expect(s.turnOn(user, session, { ...browser(1), endpoint: "https://internal.example/x" }, CHROME)).rejects.toThrow("DEVICE_NOT_SUPPORTED")
        await expect(s.turnOn(user, session, { ...browser(1), auth: "x" }, CHROME)).rejects.toThrow("DEVICE_NOT_SUPPORTED")
        expect(db.devices).toEqual([])
    })

    it("keep ten devices each, letting go of the one longest unused", async () => {
        const s = await service()
        for (let n = 1; n <= 10; n++) { await s.turnOn(user, session, browser(n), CHROME); db.devices[n - 1].lastUsedAt = new Date(n * 1000) }
        await s.turnOn(other, session, browser(50), CHROME)
        await s.turnOn(user, session, browser(11), CHROME)
        const theirs = db.devices.filter(d => d.userId === "u1").map(d => d.id)
        expect(theirs).toHaveLength(10)
        expect(theirs).not.toContain("d1")
        expect(db.devices.filter(d => d.userId === "u2")).toHaveLength(1)
    })

    it("follow the session Nizmo is opened in, for their own device alone", async () => {
        const s = await service()
        const { id } = await s.turnOn(user, session, browser(1), CHROME)
        const at = new Date("2026-12-24T09:00:00Z")
        expect(await s.seen(user, { sid: "sid-9", sessionVersion: 4 }, browser(1).endpoint, at)).toMatchObject({ id })
        expect(db.devices[0]).toMatchObject({ sid: "sid-9", sessionVersion: 4, lastUsedAt: at })
        db.companies.c1.deviceNoticesOn = false
        expect(await s.seen(user, session, browser(1).endpoint)).toBeNull()
        expect(db.devices[0].sid).toBe("sid-9")
    })

    it("stop where somebody else opens Nizmo in that browser, even with their company's switch off", async () => {
        const s = await service()
        await s.turnOn(user, session, browser(1), CHROME)
        await s.turnOn(user, session, browser(2), CHROME)
        expect(await s.seen({ ...other, companyId: "c2" }, { sid: "sid-9", sessionVersion: 0 }, browser(1).endpoint)).toBeNull()
        expect(db.devices.map(d => d.endpoint)).toEqual([browser(2).endpoint])
    })

    it("are removed only by whoever they belong to", async () => {
        const s = await service()
        const { id } = await s.turnOn(user, session, browser(1), CHROME)
        expect(await s.remove(other, id)).toBe(false)
        expect(await s.remove({ ...client, id: "u1" }, id)).toBe(false)
        expect(db.devices).toHaveLength(1)
        expect(await s.remove(user, id)).toBe(true)
        expect(db.devices).toEqual([])
    })

    it("stop in the browser signed out of, and in no other", async () => {
        const s = await service()
        await s.turnOn(user, session, browser(1), CHROME)
        await s.turnOn(user, { sid: "sid-2", sessionVersion: 3 }, browser(2), CHROME)
        await s.signedOut(user, "sid-1")
        expect(db.devices.map(d => d.sid)).toEqual(["sid-2"])
    })

    it("send one to try, and forget a browser that gave them up", async () => {
        const s = await service()
        const { id } = await s.turnOn(user, session, browser(1), CHROME)
        const message = { title: "Nizmo", body: "Here.", language: "en" as const, page: "/dashboard/notification-settings" }
        const send = vi.fn(async () => "SENT" as const)
        expect(await s.test(user, id, message, send)).toBe("SENT")
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ endpoint: browser(1).endpoint }), { ...message, notices: [], read: null }, 60)
        expect(await s.test(other, id, message, send)).toBe("NOT_FOUND")
        db.companies.c1.deviceNoticesOn = false
        expect(await s.test(user, id, message, send)).toBe("NOT_FOUND")
        db.companies.c1.deviceNoticesOn = true
        expect(await s.test(user, id, message, async () => "INVALID_TOKEN")).toBe("INVALID_TOKEN")
        expect(db.devices).toEqual([])
    })

    it("keep what each person chose, and none for a client's people", async () => {
        const s = await service()
        const choices = { kindsOff: ["RESULTS"], quietOn: false, quietFrom: 1320, quietTo: 480 }
        await s.choose(user, choices)
        expect((await s.settings(user) as Row).choices).toMatchObject(choices)
        expect((await s.settings(other) as Row).choices.kindsOff).toEqual([])
        await expect(s.choose(client, choices)).rejects.toThrow("DEVICE_NOTICES_OFF")
    })
})

describe("what the routes take", () => {
    it("is a browser's subscription, and choices that make sense", async () => {
        const { deviceChoicesSchema, turnOnDeviceSchema } = await import("./validations/notice-device.schema")
        expect(turnOnDeviceSchema.safeParse({ endpoint: "not one", keys: {} }).success).toBe(false)
        const choices = { kindsOff: ["RESULTS", "RESULTS"], quietOn: true, quietFrom: 1320, quietTo: 480 }
        expect(deviceChoicesSchema.parse(choices).kindsOff).toEqual(["RESULTS"])
        expect(deviceChoicesSchema.safeParse({ ...choices, kindsOff: ["CLIENT"] }).success).toBe(false)
        expect(deviceChoicesSchema.safeParse({ ...choices, quietTo: 1320 }).success).toBe(false)
        expect(deviceChoicesSchema.safeParse({ ...choices, quietTo: 1440 }).success).toBe(false)
    })
})
