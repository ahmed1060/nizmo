import { describe, it, expect, vi, beforeEach } from "vitest"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { englishNotice } from "./notice-row"
import type { FeedRow } from "./requests/kinds"

/**
 * Part of a day's overtime approved (ATTENDANCE_PLAN.md §13.1): what its
 * window says as the minutes are typed, what the service takes and refuses,
 * whom it tells and what, and out of how many a decision and a day say.
 */

vi.setConfig({ testTimeout: 60_000 })

/** The day the decision is on, as the engine holds it; none, before it's worked out. */
const state = {
    day: null as { overtimeMinutes: number } | null,
    saved: [] as any[],
    told: [] as any[],
    days: [] as any[],
    asked: [] as any[],
    decisions: [] as any[],
    requiresApproval: true,
}
const tx = {
    user: { findFirst: async () => ({ id: "e1" }) },
    superAdmin: { findUnique: async () => null },
    attendanceDay: { findUnique: async () => state.day },
    overtimeApproval: { upsert: async ({ create }: any) => { state.saved.push(create); return { id: "o1", ...create, decidedAt: new Date() } } },
}
vi.mock("@/lib/prisma", () => ({ prisma: {
    $transaction: async (work: (t: unknown) => unknown) => work(tx),
    attendanceDay: { findMany: async (query: any) => { state.asked.push(query); return state.days } },
    overtimeApproval: { findMany: async (query: any) => { state.asked.push(query); return state.decisions } },
} }))
vi.mock("@/lib/services/attendance-policy.service", () => ({ AttendancePolicyService: {
    versions: async () => [{ effectiveFrom: "2026-01-01", body: { overtime: { enabled: true, requiresApproval: state.requiresApproval } } }],
} }))
vi.mock("@/lib/services/attendance-lock", async importOriginal => ({
    ...(await importOriginal<typeof import("@/lib/services/attendance-lock")>()),
    lockDateMonths: async () => ["2026-10"], lockMonths: async () => {}, lockedMonths: async () => new Set(),
}))
vi.mock("@/lib/services/attendance-calendar.service", async importOriginal => ({
    ...(await importOriginal<typeof import("@/lib/services/attendance-calendar.service")>()),
    AttendanceCalendarService: { today: async () => "2026-10-20" },
}))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async () => {} }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => {} } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async (...args: any[]) => { state.told.push(args[2]) } } }))

beforeEach(() => { Object.assign(state, { day: { overtimeMinutes: 120 }, saved: [], told: [], days: [], asked: [], decisions: [], requiresApproval: true }) })

const english = (key: string) => (en as Record<string, string>)[key]
const arabic = (key: string) => (ar as Record<string, string>)[key]

describe("its window", () => {
    it("says what the minutes typed leave unpaid", async () => {
        const { overtimePartHint } = await import("@/components/OvertimePartDialog")
        expect(overtimePartHint("", 120, english as any, "en")).toBe("Out of 120 minutes.")
        expect(overtimePartHint("60", 120, english as any, "en")).toBe("Out of 120 minutes. The rest, 60 minutes, isn't paid.")
        expect(overtimePartHint("120", 120, english as any, "en")).toBe(en.overtime_part_all)
        expect(overtimePartHint("150", 120, english as any, "en")).toBe("Out of 120 minutes.")
        expect(overtimePartHint("60", 120, arabic as any, "ar")).toBe("من أصل ١٢٠ دقيقة. لا يُدفع الباقي، وهو ٦٠ دقيقة.")
        expect(overtimePartHint("118", 120, arabic as any, "ar")).toBe("من أصل ١٢٠ دقيقة. لا يُدفع الباقي، وهو دقيقتان.")
    })

    it("takes a whole number of minutes, from one to all of the day's overtime", async () => {
        const { overtimePartError } = await import("@/components/OvertimePartDialog")
        for (const typed of ["", " ", "0", "-5", "7.5", "ten"]) expect(overtimePartError(typed, 120, english as any, "en"), typed).toBe(en.requests_overtime_minutes_required)
        for (const typed of ["1", "60", "120"]) expect(overtimePartError(typed, 120, english as any, "en"), typed).toBeUndefined()
        expect(overtimePartError("121", 120, english as any, "en")).toBe("No more than that day's overtime can be approved: 120 minutes.")
        expect(overtimePartError("150", 120, arabic as any, "ar")).toBe("لا يمكن اعتماد أكثر من العمل الإضافي في ذلك اليوم، وهو ١٢٠ دقيقة.")
    })
})

describe("the decision", () => {
    const decide = async (fields: { minutes?: number; note?: string; date?: string; status?: "APPROVED" | "REJECTED" }) => {
        const { AttendanceRequestService } = await import("@/lib/services/attendance-request.service")
        return AttendanceRequestService.decideOvertime("c1", { userId: "e1", date: "2026-10-18", status: "APPROVED", ...fields }, "a1")
    }

    it("keeps the part approved, and tells whose it is out of how many, and why where it was said", async () => {
        await decide({ minutes: 60 })
        expect(state.saved[0]).toMatchObject({ status: "APPROVED", approvedMinutes: 60 })
        expect(state.told[0]).toMatchObject({ key: "notice_att_overtime_part_approved", params: { minutes: 60, total: 120 } })
        await decide({ minutes: 60, note: "Only the report was asked for" })
        expect(englishNotice(state.told[1])).toContain("60 of 120 min of your overtime")
        expect(englishNotice(state.told[1])).toContain("Reason: Only the report was asked for")
    })

    it("all of it reads as it did, unless a reason came with it", async () => {
        await decide({})
        await decide({ minutes: 120 })
        expect(state.saved.map(s => s.approvedMinutes)).toEqual([120, 120])
        expect(state.told.map(n => n.key)).toEqual(["notice_att_overtime_approved", "notice_att_overtime_approved"])
        await decide({ minutes: 120, note: "Well done" })
        expect(state.told[2]).toMatchObject({ key: "notice_att_overtime_part_approved", params: { minutes: 120, total: 120 } })
    })

    it("is refused for more than a day that's over had, and saves nothing", async () => {
        await expect(decide({ minutes: 121 })).rejects.toThrow("OVERTIME_MORE_THAN_WORKED")
        expect(state.saved).toEqual([])
        expect(state.told).toEqual([])
    })

    it("ahead of a day, or while it runs, is a limit as before", async () => {
        for (const date of ["2026-10-20", "2026-10-25"]) await decide({ date, minutes: 180 })
        state.day = null
        await decide({ minutes: 180 })
        expect(state.saved.map(s => s.approvedMinutes)).toEqual([180, 180, 180])
        expect(new Set(state.told.map(n => n.key))).toEqual(new Set(["notice_att_overtime_approved"]))
    })

    it("turned down, says so and why, as before", async () => {
        await decide({ status: "REJECTED", note: "Not asked for" })
        expect(state.saved[0]).toMatchObject({ status: "REJECTED", approvedMinutes: 0 })
        expect(state.told[0].key).toBe("notice_att_overtime_rejected")
    })
})

describe("what the days list is given", () => {
    const date = new Date("2026-10-18T00:00:00Z")
    const dayRow = (fields: object) => ({ id: "d1", userId: "e1", date, overtimeMinutes: 120, overtimeStatus: "APPROVED", firstInAt: null, lastOutAt: null, deductionDays: 0, user: { firstName: "Ehab", lastName: "One", teamLeaderId: null }, ...fields })
    const listed = async () => {
        const { AttendanceEngineService } = await import("@/lib/services/attendance-engine.service")
        return (await AttendanceEngineService.days("c1", { from: "2026-10-01", to: "2026-10-31" }, { kind: "COMPANY" })).map(d => d.overtimeApprovedMinutes)
    }

    it("is what was approved of a day's overtime, and nothing on a day waiting", async () => {
        state.days = [dayRow({}), dayRow({ id: "d2", userId: "e2", overtimeStatus: "PENDING" })]
        state.decisions = [{ userId: "e1", date, approvedMinutes: 60 }]
        expect(await listed()).toEqual([60, null])
        expect(state.asked[1].where).toMatchObject({ companyId: "c1", status: "APPROVED", userId: { in: ["e1"] } })
    })

    it("asks for no decisions where none was approved, and passes over an old one where the policy pays all of it", async () => {
        state.days = [dayRow({ overtimeStatus: "NONE" })]
        expect(await listed()).toEqual([null])
        expect(state.asked).toHaveLength(1)
        state.requiresApproval = false
        state.days = [dayRow({})]
        state.decisions = [{ userId: "e1", date, approvedMinutes: 60 }]
        expect(await listed()).toEqual([null])
    })
})

describe("what Requests is given", () => {
    it("says out of how many on an approval, and leaves a rejection as it was", async () => {
        const { withWorkedOvertime } = await import("@/lib/requests/feed")
        const row = (id: string, status: string, date: string) => ({ id, status, kind: "overtime", overtime: { companyId: "c1", userId: "e1", date, minutes: null, firstIn: null, lastOut: null, approvedMinutes: status === "APPROVED" ? 60 : null, note: null } }) as unknown as FeedRow
        state.days = [{ companyId: "c1", userId: "e1", date: new Date("2026-10-18T00:00:00Z"), overtimeMinutes: 120 }]
        const rows = await withWorkedOvertime([row("a", "APPROVED", "2026-10-18"), row("b", "REJECTED", "2026-10-17"), row("c", "APPROVED", "2026-10-16")])
        expect(rows.map(r => r.overtime!.minutes)).toEqual([120, null, null])
        expect(state.asked[0].where.overtimeStatus).toBe("APPROVED")
        expect(state.asked[0].where.OR).toEqual(["2026-10-18", "2026-10-16"].map(d => ({ companyId: "c1", userId: "e1", date: new Date(`${d}T00:00:00Z`) })))
        state.asked = []
        await withWorkedOvertime([row("b", "REJECTED", "2026-10-17")])
        expect(state.asked).toEqual([])
        // The policy now pays all of the day's overtime: the rest of it isn't unpaid (review on #666).
        state.requiresApproval = false
        expect((await withWorkedOvertime([row("a", "APPROVED", "2026-10-18")])).map(r => r.overtime!.minutes)).toEqual([null])
    })
})
