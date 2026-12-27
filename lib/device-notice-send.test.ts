import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Sending the bell's notices to browsers (lib/services/device-notice.service.ts):
 * who gets which, once, and what happens when a browser is gone or a send
 * fails. The database is a few arrays, asked with the service's own filters.
 */

type Row = Record<string, any>
const { db, table } = vi.hoisted(() => {
    const db = { devices: [] as Row[], notices: [] as Row[], users: [] as Row[], admins: [] as Row[], clients: [] as Row[], system: null as Row | null, errors: [] as Row[] }
    const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
        if (key === "AND") return (want as Row[]).every(w => matches(row, w))
        if (key === "OR") return (want as Row[]).some(w => matches(row, w))
        const has = row[key]
        if (want === null || typeof want !== "object" || want instanceof Date) return want instanceof Date ? has?.getTime() === want.getTime() : has === want
        return Object.entries(want as Row).every(([op, v]) =>
            op === "in" ? v.includes(has) : has != null && (op === "lt" ? has < v : op === "gte" ? has >= v : (() => { throw new Error(`no ${op} here`) })()))
    })
    const table = (of: () => Row[], keep?: (rows: Row[]) => void) => ({
        findMany: async ({ where }: Row = {}) => of().filter(r => matches(r, where)).map(r => ({ ...r })),
        count: async ({ where }: Row = {}) => of().filter(r => matches(r, where)).length,
        updateManyAndReturn: async ({ where, data }: Row) => { const rows = of().filter(r => matches(r, where)); rows.forEach(r => Object.assign(r, data)); return rows.map(r => ({ id: r.id })) },
        updateMany: async ({ where, data }: Row) => { const rows = of().filter(r => matches(r, where)); rows.forEach(r => Object.assign(r, data)); return { count: rows.length } },
        deleteMany: async ({ where }: Row) => { const rows = of().filter(r => matches(r, where)); keep?.(of().filter(r => !rows.includes(r))); return { count: rows.length } },
    })
    return { db, table }
})
vi.mock("@/lib/prisma", () => ({
    prisma: {
        noticeDevice: table(() => db.devices, rows => { db.devices = rows }),
        notification: table(() => db.notices),
        user: table(() => db.users), superAdmin: table(() => db.admins), clientAccount: table(() => db.clients),
        systemSettings: { findUnique: async () => db.system },
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { logSystemError: async (e: Row) => { db.errors.push(e); return "ref" } } }))
vi.mock("@/lib/services/company.service", () => ({ CompanyService: {} }))

import { DeviceNoticeService, type DeviceMessage } from "@/lib/services/device-notice.service"

const NOW = new Date("2026-12-24T10:05:00Z") // Five past noon in Cairo.
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000)
const FULL = { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true }
const company = (c: Row = {}) => ({
    name: "Delta", nameAr: "دلتا", timezone: "Africa/Cairo", deviceNoticesOn: true, isBanned: false, clientMfaRequired: false, createdAt: new Date("2026-01-01"), trialPreset: null, trialExtensionDays: 0,
    package: FULL, payments: [{ endDate: new Date("2027-06-01"), graceExtensionHours: 0 }], ...c,
})
const user = (id: string, u: Row = {}) => ({ id, language: "ar", role: "EMPLOYEE", status: "ACTIVE", sessionVersion: 0, keptSession: null, noticeChoice: null, checkInPhones: [], company: company(), ...u })
const nobody = { userId: null, superAdminId: null, clientAccountId: null }
const device = (owner: Row, d: Row = {}) => ({ id: `d${db.devices.length + 1}`, ...nobody, ...owner, endpoint: `https://fcm.googleapis.com/${db.devices.length + 1}`, p256dh: "p", auth: "a", sid: "s1", sessionVersion: 0, createdAt: minutesAgo(5000), lastUsedAt: minutesAgo(60), ...d })
const notice = (owner: Row, messageKey: string, n: Row = {}) => {
    const row = { id: `n${db.notices.length + 1}`, ...nobody, ...owner, type: "TASK_ASSIGNED", messageKey, relatedId: "t1", read: false, pushedAt: null, pushClaimedAt: null, createdAt: minutesAgo(3), ...n }
    db.notices.push(row)
    return row
}

let sent: { endpoint: string; message: DeviceMessage; keepFor: number }[] = []
let outcome: "SENT" | "INVALID_TOKEN" | "FAILED" = "SENT"
const send = async (d: { endpoint: string }, message: DeviceMessage, keepFor: number) => { sent.push({ endpoint: d.endpoint, message, keepFor }); return outcome }
const run = (now = NOW, app = new Set<"ANDROID" | "IOS">()) => DeviceNoticeService.flush(now, send, app)

const E1 = { userId: "e1" }
beforeEach(() => {
    Object.assign(db, { devices: [], notices: [], users: [user("e1")], admins: [], clients: [], system: { maintenanceMode: false, defaultTimezone: "Africa/Cairo" }, errors: [] })
    db.devices.push(device(E1))
    sent = []
    outcome = "SENT"
})

describe("a company report's notice", () => {
    it("waits for the quiet hours' end, says its numbers and opens the report", async () => {
        const at = (time: string) => new Date(`2026-12-26T${time}:00Z`)
        notice(E1, "notice_report_week", {
            type: "COMPANY_REPORT", relatedId: "week", createdAt: at("05:00"),
            messageParams: { waiting: { key: "notice_report_waiting", params: { n: 22 } }, late: { key: "notice_report_late", params: { n: 9 } } },
        })
        // Written at 7 in Cairo, where it's quiet until 8.
        await run(at("05:05"))
        expect(sent).toEqual([])
        await run(at("06:00"))
        await run(at("06:05"))
        expect(sent.map(s => s.message)).toEqual([expect.objectContaining({ title: "دلتا", body: "تقرير الأسبوع جاهز. بحاجة لقرارك: ٢٢. أعمال متأخرة: ٩.", page: "/dashboard?report=week" })])
    })

    it("doesn't go to someone who turned its kind off, or who opened the report first", async () => {
        db.users = [user("e1", { noticeChoice: { kindsOff: ["REPORTS"], quietOn: false, quietFrom: 0, quietTo: 0 } }), user("e2")]
        db.devices.push(device({ userId: "e2" }))
        notice(E1, "notice_report_month", { type: "COMPANY_REPORT", relatedId: "month" })
        notice({ userId: "e2" }, "notice_report_month", { type: "COMPANY_REPORT", relatedId: "month", read: true })
        await run()
        expect(sent).toEqual([])
    })
})

describe("sending to a person's browsers", () => {
    it("says what the lock screen may, in their language, and opens the notice's page, once", async () => {
        const n = notice(E1, "notice_task_assigned")
        expect(await run()).toEqual({ sent: 1, notices: 1, forgotten: 0, failed: 0 })
        expect(sent).toEqual([{ endpoint: "https://fcm.googleapis.com/1", keepFor: 14_400, message: { title: "دلتا", body: "أُسندت إليك مهمة جديدة.", language: "ar", page: "/dashboard/tasks/t1", read: "/api/notifications", notices: [n.id] } }])
        expect(n.pushedAt).toEqual(NOW)
        await run()
        expect(sent).toHaveLength(1)
    })

    it("goes to each of their devices, and what waits together goes as one that opens the bell", async () => {
        db.devices.push(device(E1))
        notice(E1, "notice_task_assigned")
        notice(E1, "notice_task_imported")
        expect(await run()).toMatchObject({ sent: 1, notices: 2 })
        expect(sent.map(s => s.endpoint)).toEqual(["https://fcm.googleapis.com/1", "https://fcm.googleapis.com/2"])
        expect(sent[0].message).toMatchObject({ body: "أُسندت إليك مهمتان جديدتان.", page: "/dashboard?notices=open", read: null, notices: ["n1", "n2"] })
    })

    it("comes under the person's company's name in their language, or the one it has", async () => {
        const second = { userId: "e2" }
        db.users = [user("e1", { language: "en" }), user("e2", { company: company({ nameAr: null }) })]
        db.devices.push(device(second))
        notice(E1, "notice_task_assigned")
        notice(second, "notice_task_assigned")
        await run()
        expect(sent.map(s => [s.message.title, s.message.body])).toEqual([["Delta", "You have a new task."], ["Delta", "أُسندت إليك مهمة جديدة."]])
    })

    it("holds the next of a kind for the hour, from what went before", async () => {
        notice(E1, "notice_task_assigned", { pushedAt: minutesAgo(20), createdAt: minutesAgo(25) })
        notice(E1, "notice_obligation_given")
        await run()
        expect(sent).toEqual([])
        await run(new Date(NOW.getTime() + 40 * 60_000))
        expect(sent).toHaveLength(1)
    })

    it("still knows what held it when the run after the hour is a little late, or the morning's", async () => {
        const last = notice(E1, "notice_task_assigned", { pushedAt: minutesAgo(55), createdAt: minutesAgo(58) })
        const held = notice(E1, "notice_obligation_given", { createdAt: minutesAgo(50) })
        await run()
        expect(sent).toEqual([])
        await run(new Date(NOW.getTime() + 9 * 60_000))
        expect(sent).toHaveLength(1)
        // Went at 9:20 PM, and written at 9:25: held into quiet hours, so it goes at 8.
        Object.assign(last, { createdAt: new Date("2026-12-24T19:18:00Z"), pushedAt: new Date("2026-12-24T19:20:00Z") })
        Object.assign(held, { createdAt: new Date("2026-12-24T19:25:00Z"), pushedAt: null, pushClaimedAt: null })
        await run(new Date("2026-12-24T20:25:00Z"))
        expect(sent).toHaveLength(1)
        await run(new Date("2026-12-25T06:02:00Z"))
        expect(sent).toHaveLength(2)
    })

    it("isn't sent once read, for what stays in the bell, or for what was there before the device", async () => {
        notice(E1, "notice_task_assigned", { read: true })
        notice(E1, "notice_task_updated")
        db.devices[0].createdAt = minutesAgo(2)
        notice(E1, "notice_expense_sent")
        await run()
        expect(sent).toEqual([])
    })

    it("follows what they chose", async () => {
        db.users[0].noticeChoice = { kindsOff: ["ASSIGNED_WORK"], quietOn: true, quietFrom: 660, quietTo: 780 }
        notice(E1, "notice_task_assigned")
        notice(E1, "notice_expense_sent")
        await run()
        expect(sent).toEqual([])
        db.users[0].noticeChoice.quietOn = false
        await run()
        expect(sent.map(s => s.message.body)).toEqual(["مصروف بانتظار الاعتماد."])
    })

    it("sends nothing to an account, a company or a system that's closed, or a company that hasn't turned it on", async () => {
        notice(E1, "notice_task_assigned")
        const closed: [string, () => void][] = [
            ["suspended", () => { db.users = [user("e1", { status: "SUSPENDED" })] }],
            ["deleted", () => { db.users = [user("e1", { status: "DELETED" })] }],
            ["banned", () => { db.users = [user("e1", { company: company({ isBanned: true }) })] }],
            ["locked, its Admin too", () => { db.users = [user("e1", { role: "ADMIN", company: company({ payments: [{ endDate: new Date("2026-11-01"), graceExtensionHours: 0 }] }) })] }],
            ["switch off", () => { db.users = [user("e1", { company: company({ deviceNoticesOn: false }) })] }],
            ["maintenance", () => { db.users = [user("e1")]; db.system = { maintenanceMode: true, defaultTimezone: null } }],
        ]
        for (const [why, close] of closed) {
            close()
            await run()
            expect(sent, why).toEqual([])
            expect(db.devices, why).toHaveLength(1)
        }
    })

    it("stops with the session it was turned on from, and stays with one its password was changed from", async () => {
        notice(E1, "notice_task_assigned")
        db.users[0] = user("e1", { sessionVersion: 1, keptSession: "1:s1" })
        db.devices.push(device(E1, { sid: "another" }))
        expect(await run()).toMatchObject({ sent: 1, forgotten: 1 })
        expect(db.devices.map(d => d.sid)).toEqual(["s1"])
        expect(sent).toHaveLength(1)
    })

    it("forgets a browser that gave it up, and one not opened for 30 days", async () => {
        db.devices.push(device(E1, { lastUsedAt: minutesAgo(31 * 24 * 60) }))
        const n = notice(E1, "notice_task_assigned")
        outcome = "INVALID_TOKEN"
        expect(await run()).toMatchObject({ sent: 0, forgotten: 2, failed: 0 })
        expect(db.devices).toEqual([])
        expect(n).toMatchObject({ pushedAt: null, pushClaimedAt: null })
        expect(db.errors).toEqual([])
    })

    it("tries a failed one again while it's in time, and says so to the Super Admin when nothing got through", async () => {
        const n = notice(E1, "notice_task_assigned")
        outcome = "FAILED"
        expect(await run()).toMatchObject({ sent: 0, failed: 1 })
        expect(n).toMatchObject({ pushedAt: null, pushClaimedAt: null })
        expect(db.errors).toHaveLength(1)
        outcome = "SENT"
        expect(await run(new Date(NOW.getTime() + 5 * 60_000))).toMatchObject({ sent: 1 })
        notice(E1, "notice_expense_sent")
        outcome = "FAILED"
        await run()
        outcome = "SENT"
        await run(new Date(NOW.getTime() + 40 * 60_000))
        expect(sent.at(-1)!.message.body).toBe("مصروف بانتظار الاعتماد.")
        expect(sent).toHaveLength(3)
    })

    it("leaves alone what another run is sending", async () => {
        notice(E1, "notice_task_assigned", { pushClaimedAt: new Date(NOW.getTime() - 30_000) })
        await run()
        expect(sent).toEqual([])
    })

    it("starts further along each run, so services that don't answer never keep the same people last", async () => {
        const ids = Array.from({ length: 60 }, (_, i) => `u${i}`)
        db.users = ids.map(id => user(id))
        db.devices = []
        for (const id of ids) { db.devices.push(device({ userId: id })); notice({ userId: id }, "notice_task_assigned") }
        outcome = "FAILED"
        const reachedFirst = new Set<string>()
        // Half an hour of runs, each with time for ten of the sixty.
        for (let i = 0; i < 6; i++) {
            sent = []
            await run(new Date(NOW.getTime() + i * 5 * 60_000))
            expect(sent).toHaveLength(60)
            sent.slice(0, 10).forEach(s => reachedFirst.add(s.endpoint))
        }
        expect(reachedFirst.size).toBe(60)
    })

    it("does nothing without the server's keys", async () => {
        notice(E1, "notice_task_assigned")
        expect(await DeviceNoticeService.flush(NOW, null, new Set())).toMatchObject({ sent: 0, skipped: "NOT_CONFIGURED" })
    })
})

describe("one way out for each notice", () => {
    const phone = { status: "ACTIVE", platform: "ANDROID", pushToken: "tok" }
    beforeEach(() => {
        db.users = [user("e1", { checkInPhones: [phone] })]
        notice(E1, "notice_att_day_incomplete", { type: "ATTENDANCE_DAY", relatedId: "/dashboard/attendance" })
    })

    it("leaves a person's own attendance to the check-in app where it takes it, and nothing else", async () => {
        notice(E1, "notice_task_assigned")
        await run(NOW, new Set(["ANDROID"]))
        expect(sent.map(s => s.message.body)).toEqual(["أُسندت إليك مهمة جديدة."])
    })

    it("isn't held, or taken for too late, by what the app pushed", async () => {
        notice(E1, "notice_att_permission_approved", { type: "ATTENDANCE_REQUEST", pushedAt: minutesAgo(15), createdAt: minutesAgo(20) })
        notice(E1, "notice_expense_approved")
        await run(NOW, new Set(["ANDROID"]))
        expect(sent.map(s => s.message.body)).toEqual(["تم اعتماد مصروفك."])
    })

    it("sends it to their browsers where the app doesn't: no phone, no add-on, or no way to send to that phone", async () => {
        for (const [platforms, change] of [[["IOS"], {}], [["ANDROID"], { checkInPhones: [] }], [["ANDROID"], { company: company({ package: { ...FULL, hasAttendanceMobile: false } }) }]] as const) {
            Object.assign(db.notices[0], { pushedAt: null, pushClaimedAt: null })
            db.users = [user("e1", { checkInPhones: [phone], ...change })]
            sent = []
            await run(NOW, new Set(platforms))
            expect(sent.map(s => s.message.body)).toEqual(["توجد بصمة ناقصة في سجل حضورك."])
        }
    })
})

describe("the others", () => {
    it("reaches a Super Admin, in maintenance too", async () => {
        const S1 = { superAdminId: "s1" }
        db.admins = [{ id: "s1", language: "en", sessionVersion: 0, keptSession: null, noticeChoice: null }]
        db.devices.push(device(S1))
        db.system = { maintenanceMode: true, defaultTimezone: null }
        notice(S1, "notice_att_in_company", { type: "ATTENDANCE_TERMINAL", relatedId: null })
        await run()
        expect(sent.map(s => [s.message.title, s.message.body])).toEqual([["Nizmo", "Attendance scans from a terminal aren't arriving."]])
    })

    it("reaches a client's people under the company's name, their security at any hour, and nothing once the portal closes", async () => {
        const C1 = { clientAccountId: "c1" }
        const client = (c: Row = {}) => ({ id: "c1", name: "Mona", email: "m@x", language: "ar", sessionVersion: 0, keptSession: null, activatedAt: minutesAgo(9000), clientId: "k1", companyId: "co", client: { id: "k1", name: "K", nameAr: null, archivedAt: null }, company: company(), ...c })
        db.clients = [client()]
        db.devices.push(device(C1))
        const night = new Date("2026-12-24T23:30:00Z")
        const late = { createdAt: new Date(night.getTime() - 60_000), type: "CLIENT_STATEMENT_APPROVED" }
        notice(C1, "notice_client_statement_approved", late)
        notice(C1, "notice_portal_security_new_browser", { ...late, type: "CLIENT_PORTAL_SECURITY", relatedId: null })
        await run(night)
        expect(sent.map(s => s.message)).toEqual([{ title: "دلتا", body: "تم تسجيل الدخول إلى حسابك من جهاز جديد.", language: "ar", page: "/portal/security", read: "/api/portal/notifications", notices: ["n2"] }])
        expect(sent[0].keepFor).toBe(1800)
        // The statement waits for the morning, and the portal closes first.
        db.clients = [client({ client: { id: "k1", name: "K", nameAr: null, archivedAt: night } })]
        await run(new Date("2026-12-25T06:00:00Z"))
        expect(sent).toHaveLength(1)
        db.clients = [client()]
        await run(new Date("2026-12-25T06:05:00Z"))
        expect(sent[1].message).toMatchObject({ body: "كشف حساب جديد متاح في البوابة.", page: "/portal/statements/t1" })
    })
})
