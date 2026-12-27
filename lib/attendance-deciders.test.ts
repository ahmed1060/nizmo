import { beforeEach, describe, expect, it, vi } from "vitest"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { noticeDate, noticeTime, renderNotice, type NoticeText } from "./notice"
import { attendanceNoticeTarget } from "./attendance-notice-target"
import { isForTheApp } from "./services/push.service"
import { deviceRule, deviceText } from "./device-notice"

/**
 * Whoever decides permission hours, a mission or a missing punch hears that
 * one waits (LATER_CHANGES_PLAN.md §7.78): who's told, what they read, where
 * it opens, and by which way it reaches a device. That asking for each tells
 * them, and a refused one doesn't, is in the services' own tests against
 * Postgres (attendance-request.db.test.ts, mission-requests.db.test.ts).
 *
 * And of overtime, which nobody asks for: it waits once a day is worked out
 * (§7.80), so each hears once of all that's theirs.
 */

const told: unknown[][] = []
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: {
    notifyMany: async (...args: unknown[]) => { told.push(args) },
    notify: async (...args: unknown[]) => { told.push(args.slice(0, 4)) },
} }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/services/company.service", () => ({ CompanyService: {} }))
beforeEach(() => { told.length = 0 })

const WAITING = ["notice_att_permission_requested", "notice_att_mission_requested", "notice_att_missing_reported"] as const

describe("who's told", () => {
    const db = (person: unknown) => {
        const asked: any[] = []
        return { asked, user: { findUnique: async () => person, findMany: async ({ where }: any) => { asked.push(where); return [{ id: "a1" }, { id: "l1" }] } } }
    }
    const ask = async (person: unknown) => {
        const { tellDeciders } = await import("./services/attendance-deciders")
        const tx = db(person)
        await tellDeciders(tx as any, { companyId: "c1", userId: "e1", permission: "attendance.approve_missions" }, {
            type: "ATTENDANCE_REQUEST", key: "notice_att_mission_requested", params: { when: "today" }, relatedId: "m1",
        })
        return tx
    }
    const holding = (scope: string) => ({ assignedRole: { grants: { some: { permission: "attendance.approve_missions", scope } } } })

    it("is everyone in the company who may decide it, their team leader where that's the team's, at work, and never themselves", async () => {
        const tx = await ask({ firstName: "Ehab", lastName: "One", teamLeaderId: "l1" })
        expect(tx.asked).toEqual([{ id: { not: "e1" }, companyId: "c1", status: { in: ["ACTIVE", "OFFLINE"] }, OR: [holding("COMPANY"), { id: "l1", ...holding("TEAM") }] }])
        expect(told).toEqual([[["a1", "l1"], "ATTENDANCE_REQUEST", { key: "notice_att_mission_requested", params: { name: "Ehab One", when: "today" } }, "m1", tx]])
    })

    it("is the company's alone for someone with no team leader", async () => {
        expect((await ask({ firstName: "Ehab", lastName: "One", teamLeaderId: null })).asked[0].OR).toEqual([holding("COMPANY")])
    })
})

describe("overtime that starts waiting", () => {
    const people = [
        { id: "e1", firstName: "Ehab", lastName: "One", teamLeaderId: "l1" },
        { id: "e2", firstName: "Eman", lastName: "Two", teamLeaderId: "l1" },
        { id: "e3", firstName: "Essam", lastName: "Three", teamLeaderId: null },
        { id: "a1", firstName: "Amal", lastName: "Admin", teamLeaderId: null },
    ]
    const holding = (scope: string) => ({ assignedRole: { grants: { some: { permission: "attendance.approve_overtime", scope } } } })
    const asked: any[] = []
    const tell = async (days: { id: string; userId: string; date: string }[]) => {
        const { tellOvertimeWaits } = await import("./services/attendance-deciders")
        asked.length = 0
        await tellOvertimeWaits({ user: { findMany: async ({ where }: any) => {
            if (!where.companyId) return people.filter(p => where.id.in.includes(p.id))
            asked.push(where)
            // The company's: Amal, and Basma. Their team's: l1.
            return where.id ? [{ id: "l1" }] : [{ id: "a1" }, { id: "b1" }]
        } } } as any, "c1", days)
        return told
    }
    const LIST = "/dashboard/requests?tab=review&kind=overtime&show=waiting"

    it("says whose and which day when it's one, opening that day", async () => {
        const notice = { key: "notice_att_overtime_waiting", params: { name: "Ehab One", date: { date: "2026-10-18T00:00:00.000Z" } } }
        expect(await tell([{ id: "d1", userId: "e1", date: "2026-10-18" }])).toEqual(
            ["a1", "b1", "l1"].map(id => [id, "ATTENDANCE_REQUEST", notice, `${LIST}&highlight=d1`]))
        const atWork = { companyId: "c1", status: { in: ["ACTIVE", "OFFLINE"] } }
        expect(asked).toEqual([{ ...atWork, ...holding("COMPANY") }, { ...atWork, id: { in: ["l1"] }, ...holding("TEAM") }])
    })

    it("is one notice for each decider, counting only what they decide: never their own, and a leader's team's alone", async () => {
        const night = [["d1", "e1"], ["d2", "e2"], ["d3", "e3"], ["d4", "a1"]].map(([id, userId]) => ({ id, userId, date: "2026-10-18" }))
        const many = (count: number) => ({ key: "notice_att_overtime_waiting_many", params: { count } })
        expect(await tell(night)).toEqual([
            ["a1", "ATTENDANCE_REQUEST", many(3), LIST],
            ["b1", "ATTENDANCE_REQUEST", many(4), LIST],
            ["l1", "ATTENDANCE_REQUEST", many(2), LIST],
        ])
    })

    it("tells nobody of their own day, and nothing at all when none waits", async () => {
        expect((await tell([{ id: "d4", userId: "a1", date: "2026-10-18" }])).map(x => x[0])).toEqual(["b1"])
        told.length = 0
        expect(await tell([])).toEqual([])
        expect(asked).toEqual([])
    })

    it("is told as it starts to wait, once, for this month and last", async () => {
        const { overtimeStartsWaiting: starts } = await import("./services/attendance-deciders")
        for (const was of [undefined, "NONE", "NOT_COUNTED", "APPROVED", "REJECTED"]) expect(starts(was, "PENDING", "2026-10-18", "2026-10-20")).toBe(true)
        expect(starts("PENDING", "PENDING", "2026-10-18", "2026-10-20")).toBe(false)
        for (const now of ["NONE", "NOT_COUNTED", "APPROVED", "REJECTED"]) expect(starts(undefined, now, "2026-10-18", "2026-10-20")).toBe(false)
        expect(starts(undefined, "PENDING", "2026-09-01", "2026-10-31")).toBe(true)
        expect(starts(undefined, "PENDING", "2026-08-31", "2026-10-01")).toBe(false)
        expect(starts(undefined, "PENDING", "2026-12-01", "2027-01-05")).toBe(true)
    })
})

describe("what they get", () => {
    const read = (text: NoticeText, language: "en" | "ar") => renderNotice(text, key => (language === "ar" ? ar : en)[key], noticeDate(language), noticeTime(language))
    const date = { date: "2026-10-19T00:00:00.000Z" }

    it("says who asked, for what and when, in the reader's language", () => {
        const permission: NoticeText = { key: "notice_att_permission_requested", params: { name: "Ehab One", date, start: "16:00", end: "17:00" } }
        expect(read(permission, "en")).toBe("Ehab One has asked for permission on 19/10/2026, 16:00–17:00.")
        const mission: NoticeText = { key: "notice_att_mission_requested", params: { name: "Ehab One", when: { key: "notice_mission_day", params: { date } } } }
        expect(read(mission, "en")).toBe("Ehab One has asked for a mission on 19/10/2026.")
        const missing: NoticeText = { key: "notice_att_missing_reported", params: { name: "Ehab One", date, time: "17:05" } }
        expect(read(missing, "en")).toBe("Ehab One has reported a missing punch at 17:05 on 19/10/2026.")
        for (const text of [permission, mission, missing]) expect(read(text, "ar")).toMatch(/^(طلب إذن من|طلب مأمورية من|إبلاغ من) Ehab One.*[^{}]\.$/)
    })

    it("says it of overtime, one day or several", () => {
        const one: NoticeText = { key: "notice_att_overtime_waiting", params: { name: "Ehab One", date } }
        expect(read(one, "en")).toBe("Ehab One's overtime on 19/10/2026 is waiting for your decision.")
        expect(read(one, "ar")).toMatch(/^عمل إضافي من Ehab One يوم .* بانتظار قرارك\.$/)
        const many: NoticeText = { key: "notice_att_overtime_waiting_many", params: { count: 12 } }
        expect(read(many, "en")).toBe("New days of overtime waiting for your decision: 12.")
        expect(read(many, "ar")).toBe("أيام عمل إضافي جديدة بانتظار قرارك: 12.")
        for (const messageKey of [one.key, many.key]) {
            expect(deviceRule(messageKey)?.kind).toBe("DECISIONS")
            expect(deviceText([messageKey], key => en[key], "en")).toBe("Overtime is waiting for your decision.")
            expect(isForTheApp({ type: "ATTENDANCE_REQUEST", messageKey })).toBe(false)
        }
        const list = "/dashboard/requests?tab=review&kind=overtime&show=waiting"
        expect(attendanceNoticeTarget("ATTENDANCE_REQUEST", list, many.key)).toBe(list)
    })

    it("opens the request on the Requests page, picked out", () => {
        expect(WAITING.map(key => attendanceNoticeTarget("ATTENDANCE_REQUEST", "r1", key))).toEqual(
            ["permission", "mission", "missingPunch"].map(kind => `/dashboard/requests?kind=${kind}&highlight=r1`))
    })

    it("reaches their browsers as a decision, naming nobody, and never the check-in app, which is for one's own attendance", () => {
        for (const messageKey of WAITING) {
            expect(deviceRule(messageKey)?.kind).toBe("DECISIONS")
            expect(deviceText([messageKey], key => en[key], "en")).toBe("A request is waiting for your decision.")
            expect(isForTheApp({ type: "ATTENDANCE_REQUEST", messageKey })).toBe(false)
        }
        expect(isForTheApp({ type: "ATTENDANCE_REQUEST", messageKey: "notice_att_permission_approved" })).toBe(true)
    })
})
