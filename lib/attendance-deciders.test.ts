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
 */

const told: unknown[][] = []
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notifyMany: async (...args: unknown[]) => { told.push(args) } } }))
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
