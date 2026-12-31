import { describe, it, expect, vi, beforeEach } from "vitest"
import { prismaMock } from "./permissions/employee-access.harness"

/**
 * An absent day turned into leave from Exceptions (ATTENDANCE_PLAN.md §13.1,
 * mark-leave): what's written, what's refused, and what undoing it puts back.
 * Against a real Postgres in attendance-exception.db.test.ts; here, what the
 * service sends.
 */

const did: any[] = []
const state = { locked: [] as string[], closed: "" }

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, _type: string, id: string, options: any) => { did.push(["audit", action, id, options.details, options.links]) } } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notify: async (userId: string, type: string, text: any, relatedId: string) => { did.push(["tell", userId, type, text, relatedId]) } } }))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async (companyId: string, from: string, userIds: string[]) => { did.push(["recompute", companyId, from, userIds]) } }))
vi.mock("@/lib/services/attendance-lock", () => ({
    LOCK_WAIT: {}, lockPersonDates: async (_tx: any, userId: string) => { did.push(["hold", userId]) },
    lockDateMonths: async () => ["2026-10"], lockedMonths: async () => new Set(state.locked),
}))
vi.mock("@/lib/services/mission-request.service", () => ({ missionOver: (userId: string, start: string, end: string) => ({ userId, start, end }) }))
vi.mock("@/lib/services/day-off-salary", () => ({
    deductLeave: async (_tx: any, leave: any, days: number) => { did.push(["salary", leave.id, days]); return { salaryDays: { "2026-10": days }, links: [{ type: "SALARY_ADJUSTMENT", id: "adj" }] } },
    holdLeaveMonths: async () => { did.push(["holdMonths"]) },
    changeLeaveDeduction: async (_tx: any, leave: any, days: number) => {
        if (state.closed) throw new Error(state.closed)
        did.push(["salaryTo", leave.id, days])
        return { salaryDays: {}, links: [{ type: "SALARY_ADJUSTMENT", id: "adj" }] }
    },
}))

const date = new Date("2026-10-15T00:00:00.000Z")
const world = { day: null as any, decision: null as any, leave: null as any, over: null as any, mission: null as any, credit: 5, closed: [] as { year: number; remainingCredit: number; carriedDays: number }[] }
const of = (kind: string) => did.filter(d => d[0] === kind)

beforeEach(() => {
    did.length = 0
    state.locked = []
    state.closed = ""
    Object.assign(world, { day: { status: "ABSENT", punchCount: 0 }, decision: null, leave: null, over: null, mission: null, credit: 5, closed: [] })
    prismaMock.superAdmin.findUnique = async () => null
    prismaMock.user.findFirst = async ({ where }: any) => (where.companyId === "c1" ? { id: where.id } : null)
    prismaMock.user.updateMany = async ({ where, data }: any) => {
        if (world.credit < (where.dayOffCredit?.gte ?? -Infinity)) return { count: 0 }
        world.credit -= data.dayOffCredit.decrement
        return { count: 1 }
    }
    // The years the yearly reset closed, each with its own balance (LATER_CHANGES_PLAN.md §7.81).
    prismaMock.dayOffCreditSnapshot.findMany = async () => world.closed
    prismaMock.dayOffCreditSnapshot.updateMany = async ({ where, data }: any) => {
        const year = world.closed.find(s => s.year === where.year)
        if (!year || year.remainingCredit < (where.remainingCredit?.gte ?? -Infinity)) return { count: 0 }
        year.remainingCredit -= data.remainingCredit.decrement
        return { count: 1 }
    }
    prismaMock.attendanceDay.findUnique = async () => world.day
    prismaMock.attendanceDayDecision.findUnique = async () => world.decision
    prismaMock.attendanceDayDecision.create = async ({ data }: any) => { did.push(["decision", data]); return { id: "x1", ...data } }
    prismaMock.attendanceDayDecision.delete = async ({ where }: any) => { did.push(["decisionGone", where.id]); return {} }
    prismaMock.dayOffRequest.findFirst = async () => world.over
    prismaMock.dayOffRequest.findUnique = async () => world.leave
    prismaMock.dayOffRequest.create = async ({ data }: any) => { did.push(["leave", data]); return data }
    prismaMock.dayOffRequest.delete = async ({ where }: any) => { did.push(["leaveGone", where.id]); return {} }
    prismaMock.missionRequest.findFirst = async () => world.mission
})

const mark = async (more: Record<string, unknown> = {}, actor = "admin") => (await import("@/lib/services/attendance-absence-leave.service")).AttendanceAbsenceLeaveService
    .mark("c1", { userId: "emp", date: "2026-10-15", type: "SICK", days: 1, from: "CREDIT", reason: " Sent a doctor's note ", ...more } as any, actor)
const undo = async () => (await import("@/lib/services/attendance-exception.service")).AttendanceExceptionService.withdraw("x1", "admin")

describe("turning an absent day into leave", () => {
    it("records approved leave and the decision under one id, and takes the day from the balance", async () => {
        expect(await mark()).toEqual({ id: "x1", date: "2026-10-15" })
        expect(of("decision")[0][1]).toEqual({ companyId: "c1", userId: "emp", date, subject: "ABSENCE", outcome: "EXCUSED", reason: "Sent a doctor's note", decidedById: "admin" })
        expect(of("leave")[0][1]).toEqual({ id: "x1", userId: "emp", type: "SICK", status: "APPROVED", reason: "Sent a doctor's note", date, daysDeducted: 1, deductionType: "CREDIT" })
        expect(world.credit).toBe(4)
        expect(of("salary")).toEqual([])
        expect(of("audit")[0]).toEqual(["audit", "DECIDE_ATTENDANCE_DAY", "x1", {
            companyId: "c1", userId: "emp", date: "2026-10-15", subject: "ABSENCE", outcome: "LEAVE", reason: "Sent a doctor's note", type: "SICK", daysToDeduct: 1, deductionType: "CREDIT",
        }, [{ type: "DAY_OFF_REQUEST", id: "x1" }]])
        // The day is worked out again once it's all saved.
        expect(did[did.length - 1]).toEqual(["recompute", "c1", "2026-10-15", ["emp"]])
    })

    it("tells the person their absence is leave now", async () => {
        await mark()
        const [, userId, type, text, relatedId] = of("tell")[0]
        expect([userId, type, text.key, text.params.type, relatedId]).toEqual(["emp", "DAY_OFF_RESULT", "notice_dayoff_marked", { key: "notice_dayoff_type_SICK" }, "x1"])
    })

    it("takes it out of the salary where that's picked, and leaves the balance", async () => {
        await mark({ from: "SALARY", days: 0.5 })
        expect(of("salary")).toEqual([["salary", "x1", 0.5]])
        expect(world.credit).toBe(5)
        expect(of("audit")[0][3]).toMatchObject({ deductionType: "SALARY", daysToDeduct: 0.5, salaryDays: { "2026-10": 0.5 } })
        expect(of("audit")[0][4]).toEqual([{ type: "DAY_OFF_REQUEST", id: "x1" }, { type: "SALARY_ADJUSTMENT", id: "adj" }])
    })

    it("can take no days at all, from neither", async () => {
        await mark({ from: "SALARY", days: 0 })
        expect(of("leave")[0][1]).toMatchObject({ daysDeducted: 0, deductionType: "CREDIT" })
        expect(of("salary")).toEqual([])
        expect(world.credit).toBe(5)
    })

    it("needs a reason, a real day, and someone else's", async () => {
        await expect(mark({ reason: "  " })).rejects.toThrow("REASON_REQUIRED")
        await expect(mark({ date: "2026-10-32" })).rejects.toThrow("INVALID_DATE")
        await expect(mark({}, "emp")).rejects.toThrow("CANNOT_CORRECT_OWN")
        expect(did).toEqual([])
    })

    it("is refused once the month's payroll is approved", async () => {
        state.locked = ["2026-10"]
        await expect(mark()).rejects.toThrow("PAYROLL_MONTH_LOCKED")
        expect(of("leave")).toEqual([])
    })

    it("is only for an absence on the list: not a day with a scan, one present, or one decided already", async () => {
        for (const day of [null, { status: "PRESENT", punchCount: 2 }, { status: "ABSENT", punchCount: 1 }, { status: "LEAVE", punchCount: 0 }]) {
            world.day = day
            await expect(mark()).rejects.toThrow("NOTHING_TO_DECIDE")
        }
        world.day = { status: "ABSENT", punchCount: 0 }
        world.decision = { id: "x0" }
        await expect(mark()).rejects.toThrow("NOTHING_TO_DECIDE")
        expect(of("leave")).toEqual([])
    })

    it("is never beside leave asked for or a mission on that day", async () => {
        world.over = { id: "r1" }
        await expect(mark()).rejects.toThrow("DAY_HAS_LEAVE_REQUEST")
        world.over = null
        world.mission = { id: "m1" }
        await expect(mark()).rejects.toThrow("DAY_OFF_OVERLAPS_MISSION")
        expect(of("leave")).toEqual([])
    })

    it("is refused where the balance no longer covers it, rather than taken below zero", async () => {
        world.credit = 0.5
        await expect(mark()).rejects.toThrow("INSUFFICIENT_CREDIT")
        expect(world.credit).toBe(0.5)
        expect(of("tell")).toEqual([])
    })
})

describe("a day in a year already closed, turned into leave in the next", () => {
    const LAST = { date: "2026-12-30", days: 1 }
    const old = (remainingCredit: number, carriedDays = 0) => { world.closed = [{ year: 2026, remainingCredit, carriedDays }] }

    it("comes out of its own year's credit, and leaves the new year's", async () => {
        old(3)
        await mark(LAST)
        expect([world.closed[0].remainingCredit, world.credit]).toEqual([2, 5])
    })

    it("isn't covered by the new year's, nor by days already carried into it", async () => {
        old(0)
        await expect(mark(LAST)).rejects.toThrow("INSUFFICIENT_CREDIT")
        old(2, 2)
        await expect(mark(LAST)).rejects.toThrow("INSUFFICIENT_CREDIT")
        expect([world.closed[0].remainingCredit, world.credit]).toEqual([2, 5])
    })

    it("can come out of the salary instead, from neither", async () => {
        old(0)
        await mark({ ...LAST, from: "SALARY" })
        expect([of("salary").length, world.closed[0].remainingCredit, world.credit]).toEqual([1, 0, 5])
    })
})

describe("undoing it", () => {
    const saved = (more: Record<string, unknown> = {}) => ({
        id: "x1", userId: "emp", type: "SICK", date, endDate: null, status: "APPROVED", daysDeducted: 1, deductionType: "CREDIT", user: { companyId: "c1" }, ...more,
    })
    beforeEach(() => { world.decision = { id: "x1", companyId: "c1", userId: "emp", date, subject: "ABSENCE", outcome: "EXCUSED" } })

    it("takes the leave back with the decision, and puts the day back on the balance", async () => {
        world.leave = saved()
        await undo()
        expect([of("leaveGone"), of("decisionGone")]).toEqual([[["leaveGone", "x1"]], [["decisionGone", "x1"]]])
        expect(world.credit).toBe(6)
        expect(of("audit")[0][3]).toEqual({ companyId: "c1", userId: "emp", date: "2026-10-15", subject: "ABSENCE", outcome: "LEAVE", type: "SICK", daysToDeduct: 1, deductionType: "CREDIT" })
        expect(of("tell")[0][3].key).toBe("notice_dayoff_mark_undone")
        expect(did[did.length - 1]).toEqual(["recompute", "c1", "2026-10-15", ["emp"]])
    })

    it("puts back what it took out of the salary", async () => {
        world.leave = saved({ deductionType: "SALARY" })
        await undo()
        expect(of("salaryTo")).toEqual([["salaryTo", "x1", 0]])
        expect(world.credit).toBe(5)
    })

    it("puts the day back in the year it's in, also where that year was closed since", async () => {
        world.leave = saved({ date: new Date("2026-12-30T00:00:00Z") })
        world.closed = [{ year: 2026, remainingCredit: 2, carriedDays: 0 }]
        await undo()
        expect([world.closed[0].remainingCredit, world.credit]).toEqual([3, 5])
        expect(of("leaveGone")).toEqual([["leaveGone", "x1"]])
    })

    it("is refused where a payroll or a final settlement took the days", async () => {
        world.leave = saved({ deductionType: "SALARY" })
        for (const closed of ["MONTH_CLOSED", "LEAVE_SETTLED"]) {
            state.closed = closed
            await expect(undo()).rejects.toThrow("PAYROLL_MONTH_LOCKED")
        }
        expect([of("leaveGone"), of("decisionGone"), world.credit]).toEqual([[], [], 5])
    })

    it("leaves an absence only excused as it was: nothing of leave, and nobody told", async () => {
        await undo()
        expect([of("decisionGone").length, of("leaveGone"), of("tell"), world.credit]).toEqual([1, [], [], 5])
        expect(of("audit")[0][3]).toEqual({ companyId: "c1", userId: "emp", date: "2026-10-15", subject: "ABSENCE" })
    })

    it("comes before deciding the day another way", async () => {
        world.leave = saved()
        const { AttendanceExceptionService } = await import("@/lib/services/attendance-exception.service")
        await expect(AttendanceExceptionService.decide("c1", { userId: "emp", date: "2026-10-15", subject: "ABSENCE", outcome: "ACCEPTED" }, "admin")).rejects.toThrow("NOTHING_TO_DECIDE")
    })
})

describe("what an absent day can become", () => {
    const rows = [{ id: "d1", userId: "emp", date: "2026-10-15" }, { id: "d2", userId: "emp", date: "2026-10-20" }]
    const offers = async () => (await import("@/lib/services/attendance-absence-leave")).leaveOffers("c1", rows)

    it("carries the balance, and the leave asked for that covers that day alone", async () => {
        prismaMock.company.findUnique = async () => ({ package: null })
        prismaMock.user.findMany = async () => [{ id: "emp", dayOffCredit: 4.5, dayOffCreditSnapshots: [] }]
        prismaMock.dayOffRequest.findMany = async () => [{ id: "r1", userId: "emp", type: "REGULAR", date: new Date("2026-10-14T00:00:00Z"), endDate: new Date("2026-10-16T00:00:00Z"), reason: "Wedding" }]
        const out = await offers()
        expect(out.get("d1")).toEqual({ credit: 4.5, asked: { id: "r1", type: "REGULAR", from: "2026-10-14", to: "2026-10-16", reason: "Wedding" } })
        expect(out.get("d2")).toEqual({ credit: 4.5, asked: null })
    })

    it("carries what's left of the day's own year, less what was carried out of it", async () => {
        prismaMock.company.findUnique = async () => ({ package: null })
        prismaMock.user.findMany = async () => [{ id: "emp", dayOffCredit: 21, dayOffCreditSnapshots: [{ year: 2026, remainingCredit: 6, carriedDays: 4 }] }]
        prismaMock.dayOffRequest.findMany = async () => []
        const { leaveOffers } = await import("@/lib/services/attendance-absence-leave")
        const out = await leaveOffers("c1", [{ id: "dec", userId: "emp", date: "2026-12-30" }, { id: "jan", userId: "emp", date: "2027-01-04" }])
        expect([out.get("dec")?.credit, out.get("jan")?.credit]).toEqual([2, 21])
    })

    it("is nothing in a company whose package has no leave", async () => {
        prismaMock.company.findUnique = async () => ({ package: { hasCompanyManagement: true, hasHR: false, hasAttendanceTerminals: true } })
        expect((await offers()).size).toBe(0)
    })
})
