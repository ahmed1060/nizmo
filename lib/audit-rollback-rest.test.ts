import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@prisma/client"

/**
 * Rolling back leave, salary advances, debts, a task's transfer, and changes
 * to a salary or a company's settings (LATER_CHANGES_PLAN.md §7.66, PR 10).
 * What's the same for every act is audit-rollback.test.ts's.
 */

type Row = Record<string, any>
const at = new Date("2026-12-20T10:00:00.000Z"), later = new Date("2026-12-21T10:00:00.000Z")
const state = { logs: [] as Row[], rows: {} as Record<string, Row[]>, written: [] as Row[], logged: [] as Row[], told: [] as Row[], did: [] as Row[], paidMonths: new Set<string>() }

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) =>
    want instanceof Date ? row[key]?.getTime() === want.getTime()
    : want && typeof want === "object" ? ("in" in want ? want.in.includes(row[key]) : "not" in want ? row[key] !== want.not : "gte" in want ? row[key] >= want.gte : "gt" in want ? Number(row[key]) > want.gt : true)
    : (row[key] ?? null) === want)
const rowsOf = (name: string, where?: Row) => (state.rows[name] ?? []).filter(row => matches(row, where))
const table = (name: string) => ({
    findMany: async ({ where }: Row = {}) => rowsOf(name, where),
    createMany: async ({ data }: Row) => { state.written.push({ on: name, add: data }) },
    update: async ({ where, data }: Row) => { state.written.push({ on: name, id: where.id, data }) },
    updateMany: async ({ where, data }: Row) => { state.written.push({ on: name, where, data }); return { count: rowsOf(name, where).length } },
})
const db: any = {
    ...Object.fromEntries(["dayOffRequest", "dayOffCreditSnapshot", "salaryAdjustment", "finalSettlement", "missionRequest", "user", "salaryAdvance", "debt", "task", "salaryChange", "company", "listEntry"].map(name => [name, table(name)])),
    payrollRun: { findMany: async () => state.rows.payrollRun ?? [] },
    cashAdvanceEntry: { groupBy: async () => state.rows.held ?? [] },
    auditLog: {
        findUnique: async ({ where }: Row) => state.logs.find(l => where.id ? l.id === where.id : l.rollbackOfId === where.rollbackOfId) ?? null,
        findMany: async ({ where }: Row) => state.logs.filter(l => matches(l, where)).sort((a, b) => a.createdAt - b.createdAt),
    },
    $queryRaw: async () => [],
    $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/fresh-code", () => ({ assertFreshCode: async () => {} }))
vi.mock("@/lib/services/client-expense.service", () => ({ lockExpenseClient: async () => null }))
vi.mock("@/lib/services/client-statement.service", () => ({ statementIssueOrder: [] }))
vi.mock("@/lib/services/expense-payslip.service", () => ({ ExpensePayslipService: { lock: async () => {} } }))
vi.mock("@/lib/services/attendance-lock", () => ({
    lockPersonDates: async () => {}, lockMonths: async (_tx: unknown, _company: string, months: string[]) => { state.did.push({ locked: months }) }, lockPunchMonthsOf: async () => [], punchMonthsOf: async () => [], settledPunches: async () => [],
    lockedMonths: async (_tx: unknown, _company: string, months: string[]) => new Set(months.filter(m => state.paidMonths.has(m))),
}))
vi.mock("@/lib/services/attendance-recompute", () => ({
    recomputeAfter: async (...args: unknown[]) => { state.did.push({ recompute: args }) }, recomputeForPersonFrom: async (...args: unknown[]) => { state.did.push({ recomputeFrom: args }) },
}))
vi.mock("@/lib/services/payroll-period.service", () => ({ PayrollPeriodService: { payrollMonthsOf: async (_db: unknown, _company: string, dates: string[]) => new Map(dates.map(d => [d, d.slice(0, 7)])) } }))
vi.mock("@/lib/services/day-off-salary", () => ({
    holdLeaveMonths: async () => {},
    changeLeaveDeduction: async (_tx: unknown, leave: Row, days: number) => { state.did.push({ deduct: [leave.id, days] }); return { salaryDays: {}, links: [] } },
}))
vi.mock("@/lib/services/owner.service", () => ({ holdAssignees: async () => new Set() }))
vi.mock("@/lib/services/task.service", () => ({ leaveRenewalAwaiting: async () => ({}) }))
vi.mock("@/lib/services/cash-advance.service", () => ({ CashAdvanceService: { followTransfer: async (_tx: unknown, { mayPass, current, next, picked }: Row) => { state.did.push({ follow: { current, next, picked, passes: current.filter((id: string) => mayPass({ id, teamLeaderId: null })) } }) } } }))
vi.mock("@/lib/services/work-notices", () => ({ tellTaskReviewers: async (_tx: unknown, id: string) => { state.did.push({ reviewers: id }) } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: {
    notify: async (to: string, type: string, said: Row) => { state.told.push({ to: [to], type, key: said.key }) },
    notifyMany: async (to: string[], type: string, said: Row) => { state.told.push({ to, type, key: said.key }) },
} }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...rest }: Row) => { state.logged.push({ action, entityType, entityId, inTx: tx === db, ...rest }) } } }))

const person = (id = "e1", more: Row = {}) => ({ id, companyId: "c1", status: "ACTIVE", dayOffCredit: 10, firstName: id === "e1" ? "Mona" : "Ali", lastName: "Hany", firstNameAr: null, lastNameAr: null, ...more })
const log = (id: string, action: string, entityId: string, details: Row = {}, more: Row = {}) => ({ id, action, entityId, details, links: null, createdAt: at, rollbackOfId: null, ...more })
const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Super Admin" } }

beforeEach(() => { Object.assign(state, { logs: [], rows: {}, written: [], logged: [], told: [], did: [], paidMonths: new Set() }) })
const service = async () => (await import("./services/rollback.service")).RollbackService
const standing = async (id: string) => (await service()).statesOf(state.logs as any).then(all => all.get(id))
const shown = async (id: string) => (await service()).preview(superAdmin, id)
/** Rolled back as the dialog showed it; else what refused it. */
const rollBack = async (id: string) => {
    try { await (await service()).rollBack(superAdmin, id, { reason: "By mistake", code: "123456", seenAt: (await shown(id)).seenAt }) } catch (e) { return (e as Error).message }
    return null
}
const closedAs = async (id: string, why: string) => {
    expect(await standing(id)).toEqual({ state: "closed", why })
    expect(await rollBack(id)).toBe(`ROLLBACK_${why}`)
    expect([state.written, state.logged]).toEqual([[], []])
}

describe("leave", () => {
    const leave = (more: Row = {}) => ({
        id: "r1", userId: "e1", status: "APPROVED", date: new Date("2026-12-21T00:00:00Z"), endDate: new Date("2026-12-22T00:00:00Z"), daysDeducted: 2, deductionType: "CREDIT",
        rejectionReason: null, updatedAt: at, user: person(), ...more,
    })
    const approved = () => log("l1", "APPROVE_DAY_OFF_REQUEST", "r1")
    beforeEach(() => { state.rows = { dayOffRequest: [leave()], user: [person()] } })

    it("approved waits for a decision again, with its days back on the balance", async () => {
        state.logs = [approved()]
        expect(await shown("l1")).toMatchObject({ will: "APPROVE_DAY_OFF_REQUEST", days: 2, date: "2026-12-21", dateTo: "2026-12-22", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([
            { on: "dayOffRequest", where: { id: "r1", status: "APPROVED", updatedAt: at }, data: { status: "PENDING", daysDeducted: 0, deductionType: "CREDIT", rejectionReason: null } },
            { on: "user", where: { id: "e1" }, data: { dayOffCredit: { decrement: -2 } } },
        ])
        expect(state.logged[0]).toMatchObject({ action: "ROLL_BACK", entityType: "DAY_OFF_REQUEST", rollbackOfId: "l1", inTx: true, before: { status: "APPROVED", daysDeducted: 2 }, after: { status: "PENDING", daysDeducted: 0 } })
        expect(state.told).toEqual([{ to: ["e1"], type: "DAY_OFF_RESULT", key: "notice_dayoff_rolled_back" }])
        expect(state.did).toContainEqual({ recompute: ["c1", "2026-12-21", ["e1"]] })
    })

    it("taken out of salary is put back there, not on the balance", async () => {
        state.rows.dayOffRequest = [leave({ deductionType: "SALARY" })]
        state.logs = [approved()]
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toContainEqual({ deduct: ["r1", 0] })
        expect(state.written.map(w => w.on)).toEqual(["dayOffRequest"])
    })

    it("isn't undone once a payroll or a final settlement counted it", async () => {
        state.logs = [approved()]
        state.paidMonths = new Set(["2026-12"])
        await closedAs("l1", "MONTH_PAID")
        // Deducted in a later month than its own, that one counts too.
        state.paidMonths = new Set(["2027-01"])
        state.rows.salaryAdjustment = [{ source: "DAY_OFF", sourceId: "r1", status: "ACTIVE", amount: 1, year: 2027, month: 1 }]
        await closedAs("l1", "MONTH_PAID")
        state.paidMonths = new Set()
        state.rows.finalSettlement = [{ userId: "e1", lastWorkingDay: new Date("2026-12-31T21:59:59.999Z") }]
        await closedAs("l1", "MONTH_PAID")
    })

    it("rejected waits for a decision again, whatever month it's in", async () => {
        state.rows.dayOffRequest = [leave({ status: "REJECTED", daysDeducted: 0, rejectionReason: "Busy week" })]
        state.paidMonths = new Set(["2026-12"])
        state.logs = [log("l1", "REJECT_DAY_OFF_REQUEST", "r1")]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toHaveLength(1)
        expect(state.logged[0].before).toEqual({ status: "REJECTED", rejectionReason: "Busy week" })
    })

    it("rejected isn't undone onto days with other leave or a mission", async () => {
        const rejected = leave({ status: "REJECTED", daysDeducted: 0 }), next = new Date("2026-12-22T00:00:00Z")
        state.logs = [log("l1", "REJECT_DAY_OFF_REQUEST", "r1")]
        state.rows.dayOffRequest = [rejected, leave({ id: "r2", status: "PENDING", date: next, endDate: null })]
        await closedAs("l1", "OVERLAPS")
        state.rows.dayOffRequest = [rejected]
        state.rows.missionRequest = [{ userId: "e1", status: "APPROVED", startDate: next, endDate: next }]
        await closedAs("l1", "OVERLAPS")
        state.rows.missionRequest = [{ userId: "e1", status: "APPROVED", startDate: new Date("2026-12-23T00:00:00Z"), endDate: new Date("2026-12-23T00:00:00Z") }]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("re-evaluated goes back to its days before, and then its approval can be undone", async () => {
        state.logs = [approved(), log("l2", "REEVALUATE_DAY_OFF_REQUEST", "r1", { oldDays: 5, newDays: 2 }, { createdAt: later })]
        expect(await standing("l1")).toEqual({ state: "closed", why: "CHANGED" })
        expect((await shown("l2")).days).toBe(5)
        expect(await rollBack("l2")).toBeNull()
        expect(state.written.map(w => w.data)).toEqual([{ status: "APPROVED", daysDeducted: 5, deductionType: "CREDIT", rejectionReason: null }, { dayOffCredit: { decrement: 3 } }])
        expect(state.told[0].key).toBe("notice_dayoff_change_rolled_back")
        state.logs.push(log("b1", "ROLL_BACK", "r1", {}, { rollbackOfId: "l2", createdAt: later }))
        state.rows.dayOffRequest = [leave({ daysDeducted: 5 })]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("isn't where their balance no longer covers the days, or they've left", async () => {
        state.logs = [log("l2", "REEVALUATE_DAY_OFF_REQUEST", "r1", { oldDays: 5, newDays: 2 })]
        state.rows.dayOffRequest = [leave({ user: person("e1", { dayOffCredit: 1 }) })]
        await closedAs("l2", "NO_CREDIT")
        state.rows.dayOffRequest = [leave({ user: person("e1", { status: "ARCHIVED" }) })]
        await closedAs("l2", "LEFT")
    })
})

describe("leave from before the balance was renewed", () => {
    const leave = (more: Row = {}) => ({ id: "r1", userId: "e1", status: "APPROVED", date: new Date("2026-12-21T00:00:00Z"), endDate: null, daysDeducted: 1, deductionType: "CREDIT", rejectionReason: null, updatedAt: at, user: person(), ...more })
    const renewed = (createdAt: Date) => log("y1", "SYSTEM_DAY_OFF_RESET", "e1", {}, { createdAt })

    it("isn't undone, unless it took nothing from it", async () => {
        state.rows = { dayOffRequest: [leave()] }
        state.logs = [log("l1", "APPROVE_DAY_OFF_REQUEST", "r1"), renewed(later)]
        await closedAs("l1", "CREDIT_RENEWED")
        for (const more of [{ daysDeducted: 0 }, { deductionType: "SALARY" }]) {
            state.rows = { dayOffRequest: [leave(more)] }
            expect(await standing("l1")).toEqual({ state: "open" })
        }
    })

    it("is once its act came after", async () => {
        state.rows = { dayOffRequest: [leave()] }
        state.logs = [log("l1", "APPROVE_DAY_OFF_REQUEST", "r1"), renewed(new Date("2026-01-01T00:00:00Z"))]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("approved after it for a day before it goes back to that year, not to this one's balance (§7.81)", async () => {
        state.rows = { dayOffRequest: [leave()], user: [person()], dayOffCreditSnapshot: [{ userId: "e1", year: 2026, remainingCredit: 4 }] }
        state.logs = [log("l1", "APPROVE_DAY_OFF_REQUEST", "r1", {}, { createdAt: later }), renewed(at)]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written.slice(1)).toEqual([{ on: "dayOffCreditSnapshot", where: { userId: "e1", year: 2026 }, data: { remainingCredit: { decrement: -1 } } }])
    })

    it("reconsidered after it goes by what that year has left, not this one's balance", async () => {
        const five = leave({ endDate: new Date("2026-12-26T00:00:00Z"), daysDeducted: 2, user: person("e1", { dayOffCredit: 0 }) })
        state.rows = { dayOffRequest: [five], user: [person()], dayOffCreditSnapshot: [{ userId: "e1", year: 2026, remainingCredit: 3, carriedDays: 0 }] }
        state.logs = [log("l2", "REEVALUATE_DAY_OFF_REQUEST", "r1", { oldDays: 5, newDays: 2 }, { createdAt: later }), renewed(at)]
        expect(await standing("l2")).toEqual({ state: "open" })
        // Nor by days of it carried into the next year by hand (§7.82).
        state.rows.dayOffCreditSnapshot[0].carriedDays = 1
        await closedAs("l2", "NO_CREDIT")
        Object.assign(state.rows.dayOffCreditSnapshot[0], { remainingCredit: 2, carriedDays: 0 })
        await closedAs("l2", "NO_CREDIT")
    })
})

describe("a salary advance", () => {
    const advance = (more: Row = {}) => ({
        id: "s1", companyId: "c1", userId: "e1", status: "APPROVED", amount: new Prisma.Decimal(6000), months: 4, firstYear: 2027, firstMonth: 2, askedMonths: 6, askedFirstYear: 2027, askedFirstMonth: 1,
        installmentsPaid: 0, repaidAt: null, settleBy: null, settledFrom: null, movedYear: null, movedMonth: null, atEnd: null, createdAt: at, updatedAt: at, user: person(), ...more,
    })

    it("approved waits for a decision again, as it was asked for", async () => {
        state.rows = { salaryAdvance: [advance()] }
        state.logs = [log("l1", "APPROVE_SALARY_ADVANCE", "s1")]
        expect(await shown("l1")).toMatchObject({ will: "APPROVE_SALARY_ADVANCE", amount: "6000.00", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{
            on: "salaryAdvance", where: { id: "s1", updatedAt: at },
            data: { status: "PENDING", decidedAt: null, decidedById: null, payMethod: null, rejectionReason: null, months: 6, firstYear: 2027, firstMonth: 1, movedYear: null, movedMonth: null },
        }])
        expect(state.told).toEqual([{ to: ["e1"], type: "SALARY_ADVANCE_RESULT", key: "notice_salary_advance_rolled_back" }])
    })

    it.each([
        ["INSTALLMENT_TAKEN", { installmentsPaid: 1 }], ["CHANGED", { settleBy: "PAYROLL", settledFrom: 1 }], ["CHANGED", { atEnd: "TAKEN" }],
        ["CHANGED", { status: "PENDING" }], ["LEFT", { user: person("e1", { status: "ARCHIVED" }) }],
    ])("approved isn't undone once it's %s", async (why, more) => {
        state.rows = { salaryAdvance: [advance(more)] }
        state.logs = [log("l1", "APPROVE_SALARY_ADVANCE", "s1")]
        await closedAs("l1", why)
    })

    it("settled early is paid back by payroll again, from the installment it had reached", async () => {
        state.rows = { salaryAdvance: [advance({ installmentsPaid: 4, repaidAt: at, settleBy: "CASH", settledFrom: 3 })] }
        state.logs = [log("l1", "SETTLE_SALARY_ADVANCE", "s1", { settledBy: "CASH" })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ settleBy: null, settledAt: null, settledFrom: null, installmentsPaid: 2, repaidAt: null })
        expect(state.told[0].key).toBe("notice_salary_advance_change_rolled_back")
        Object.assign(state, { written: [], logged: [] })
        // By payroll, until a payroll takes it.
        state.rows = { salaryAdvance: [advance({ installmentsPaid: 2, settleBy: "PAYROLL", settledFrom: 3 })] }
        state.logs = [log("l1", "SETTLE_SALARY_ADVANCE", "s1", { settledBy: "PAYROLL" })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ settleBy: null, settledAt: null, settledFrom: null })
        Object.assign(state, { written: [], logged: [] })
        state.rows = { salaryAdvance: [advance({ installmentsPaid: 4, repaidAt: at, settleBy: "PAYROLL", settledFrom: 3 })] }
        await closedAs("l1", "INSTALLMENT_TAKEN")
    })

    it("rejected, or settled early, isn't open again beside another where each may have one", async () => {
        const other = advance({ id: "s2", status: "PENDING" })
        for (const [action, more, details] of [["REJECT_SALARY_ADVANCE", { status: "REJECTED" }, {}], ["SETTLE_SALARY_ADVANCE", { installmentsPaid: 4, repaidAt: at, settleBy: "CASH", settledFrom: 3 }, { settledBy: "CASH" }]] as const) {
            state.rows = { salaryAdvance: [advance(more), other], company: [{ id: "c1", salaryAdvanceOneOpen: true }] }
            state.logs = [log("l1", action, "s1", details)]
            await closedAs("l1", "ADVANCE_OPEN")
            state.rows.company = []
            expect(await standing("l1")).toEqual({ state: "open" })
        }
    })

    it("with an installment moved has it back in its month, until it's taken", async () => {
        state.rows = { salaryAdvance: [advance({ installmentsPaid: 1, movedYear: 2027, movedMonth: 5 })] }
        state.logs = [log("l1", "MOVE_SALARY_ADVANCE_INSTALLMENT", "s1", { installment: 2, nextInstallment: { from: "2027-03", to: "2027-05" } })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ movedYear: 2027, movedMonth: 3 })
        Object.assign(state, { written: [], logged: [] })
        state.rows = { salaryAdvance: [advance({ installmentsPaid: 2, movedYear: 2027, movedMonth: 5 })] }
        await closedAs("l1", "INSTALLMENT_TAKEN")
    })
})

describe("a debt written off", () => {
    const debt = (more: Row = {}) => ({ id: "d1", companyId: "c1", userId: "e1", amount: new Prisma.Decimal(900), recoveredAmount: new Prisma.Decimal(300), status: "WAIVED", reason: "Goodwill", updatedAt: at, user: person(), ...more })

    it("is owed again, for why it was", async () => {
        state.rows = { debt: [debt()] }
        state.logs = [log("l1", "WAIVE_DEBT", "d1", { originalReason: "Broken laptop" })]
        expect(await shown("l1")).toMatchObject({ amount: "600.00", purpose: "Goodwill" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ status: "OUTSTANDING", settledAt: null, reason: "Broken laptop" })
        Object.assign(state, { written: [], logged: [] })
        state.rows = { debt: [debt({ status: "OUTSTANDING" })] }
        await closedAs("l1", "CHANGED")
    })
})

describe("a task's transfer", () => {
    const moved = (from: string[], to: string[], more: Row = {}) => ({ type: "TASK_TRANSFERRED", from: from.map(id => ({ id })), to: to.map(id => ({ id })), ...more })
    const task = (more: Row = {}) => ({
        id: "t1", title: "Fix the gate", status: "IN_PROGRESS", companyId: "c1", comments: [moved(["e1"], ["e2"])], assigneeHandIns: null, formerParts: { e1: { status: "OPEN" } }, recordId: null, renewalSettledAt: null, updatedAt: at,
        nestedUnderTaskId: null, nestedFinishedAt: null, nestedUnder: null, assignees: [person("e2"), person("e3")], formerAssignees: [{ ...person(), ownerPeriods: [] }], costs: [], checkInPunches: [], missions: [], ...more,
    })
    /** Custody this transfer passed on, and what someone holds for the task. */
    const passed = (more: Row = {}, details: Row = {}) => log("p1", "TRANSFER_CASH_ADVANCE", "e2", { amount: 200, taskId: "t1", fromUserId: "e1", toUserId: "e2", ...details }, more)
    const holding = (amount: number, kind = "TRANSFERRED", userId = "e2") => ({ forTaskId: "t1", userId, kind, _sum: { amount } })
    const transferred = (more: Row = {}) => log("l1", "TRANSFER_TASK", "t1", { newAssigneeIds: ["e2", "e3"], removedIds: ["e1"], ...more })

    it("goes back to whoever had it, with what passed with it", async () => {
        state.rows = { task: [task()], held: [holding(200)] }
        state.logs = [transferred(), passed()]
        expect(await shown("l1")).toMatchObject({ will: "TRANSFER_TASK", purpose: "Fix the gate", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        const { data } = state.written[0]
        expect(data).toMatchObject({ assignees: { set: [{ id: "e3" }, { id: "e1" }] }, formerAssignees: { disconnect: [{ id: "e1" }] }, formerParts: {}, status: "IN_PROGRESS" })
        expect(data.comments.at(-1)).toMatchObject({ type: "TASK_TRANSFERRED", rolledBack: true, from: [{ id: "e2" }], to: [{ id: "e1" }], reason: "By mistake", author: "Super Admin" })
        expect(state.did).toEqual([{ follow: { current: ["e2", "e3"], next: ["e3", "e1"], picked: "e1", passes: ["e2"] } }])
        expect(state.told).toEqual([{ to: ["e1"], type: "TASK_ASSIGNED", key: "notice_task_transfer_back" }, { to: ["e2"], type: "TASK_TRANSFERRED_AWAY", key: "notice_task_transfer_undone" }])
        expect(state.logged[0]).toMatchObject({ before: { assigneeIds: ["e2", "e3"] }, after: { assigneeIds: ["e3", "e1"] }, details: { rolledBack: "TRANSFER_TASK" } })
    })

    it("that only added someone takes them off, and is ready for review where the rest handed in", async () => {
        const handIns = [{ assigneeId: "e3", submittedAt: at.toISOString() }]
        state.rows = { task: [task({ comments: [moved([], ["e2"])], formerParts: null, formerAssignees: [], assigneeHandIns: handIns })] }
        state.logs = [transferred({ removedIds: [] })]
        expect((await shown("l1"))).toMatchObject({ will: "TRANSFER_TASK_ADDED", name: "Ali Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toMatchObject({ assignees: { set: [{ id: "e3" }] }, status: "PENDING_CONFIRMATION" })
        expect(state.did).toEqual([{ follow: { current: ["e2", "e3"], next: ["e3"], picked: null, passes: [] } }, { reviewers: "t1" }])
        expect(state.told.map(t => t.to)).toEqual([["e2"]])
    })

    it.each<[string, Row]>([
        ["WORKED", { costs: [{ authorId: "e2" }] }], ["WORKED", { checkInPunches: [{ userId: "e2" }] }], ["WORKED", { assigneeHandIns: [{ assigneeId: "e2", submittedAt: "2026-12-21T10:00:00.000Z" }] }],
        ["WORKED", { assigneeHandIns: [{ assigneeId: "e2", submittedAt: "2026-12-21T10:00:00.000Z" }, { assigneeId: "e2", submittedAt: null, resubmission: true }] }],
        ["WORKED", { comments: [moved(["e1"], ["e2"]), { type: "LOCATION_ADDED", authorId: "e2", date: "2026-12-21T10:00:00.000Z" }] }],
        ["WORKED", { attachments: [{ url: "u", uploadedById: "e2", uploadedAt: "2026-12-21T10:00:00.000Z" }] }],
        ["CHANGED", { status: "PENDING_CONFIRMATION" }], ["CHANGED", { assignees: [person("e2")] }], ["CHANGED", { formerParts: { e1: { status: "SUBMITTED" } } }],
        ["CHANGED", { comments: [moved(["e2"], ["e1"]), moved(["e1"], ["e2"])] }],
        ["GROUP_FINISHED", { nestedUnder: { nestedFinishedAt: at } }], ["UNASSIGNABLE", { formerAssignees: [{ ...person("e1", { status: "SUSPENDED" }), ownerPeriods: [] }] }],
    ])("isn't undone once it's %s", async (why, more) => {
        state.rows = { task: [task(more)] }
        state.logs = [transferred()]
        await closedAs("l1", why)
    })

    it("isn't where custody of several people passed on with it", async () => {
        state.rows = {
            task: [task({ comments: [moved(["e1", "e4"], ["e2"])], formerParts: { e1: { status: "OPEN" }, e4: { status: "OPEN" } }, formerAssignees: ["e1", "e4"].map(id => ({ ...person(id), ownerPeriods: [] })) })],
            held: [holding(200)],
        }
        state.logs = [transferred({ removedIds: ["e1", "e4"] }), passed()]
        await closedAs("l1", "CUSTODY_PASSED")
        state.logs = [transferred({ removedIds: ["e1", "e4"] })]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("isn't where custody passed on to someone who was on it already", async () => {
        state.rows = { task: [task({ comments: [moved(["e1"], ["e2"], { date: at.toISOString() })] })], held: [holding(200, "TRANSFERRED", "e3")] }
        state.logs = [transferred(), passed({ entityId: "e3" })]
        await closedAs("l1", "CUSTODY_PASSED")
        // Another task's, or an earlier transfer's, isn't this one's.
        for (const other of [passed({ entityId: "e3" }, { taskId: "t2" }), passed({ entityId: "e3", createdAt: new Date("2026-12-10T10:00:00Z") })]) {
            state.logs = [transferred(), other]
            expect(await standing("l1")).toEqual({ state: "open" })
        }
    })

    it("leaves custody given since with whoever it was given to", async () => {
        state.rows = { task: [task()], held: [holding(500, "GIVEN")] }
        state.logs = [transferred()]
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toEqual([{ follow: { current: ["e2", "e3"], next: ["e3", "e1"], picked: "e1", passes: [] } }])
    })

    it("isn't undone where what passed isn't all they hold for it, or some of it went since", async () => {
        state.logs = [transferred(), passed()]
        for (const held of [[holding(200), holding(500, "GIVEN")], [holding(200), holding(-50, "RETURNED")], [holding(200), holding(200, "GIVEN"), holding(-200, "RETURNED")], []]) {
            state.rows = { task: [task()], held }
            await closedAs("l1", "CUSTODY_PASSED")
        }
    })

    it("is undone where what they did on it came before it was theirs", async () => {
        const before = "2026-12-19T10:00:00.000Z"
        state.rows = { task: [task({
            comments: [{ type: "SUBMISSION_NOTE", authorId: "e2", date: before }, moved(["e1"], ["e2"], { date: at.toISOString() })], attachments: [{ url: "u", uploadedById: "e2", uploadedAt: before }],
            assigneeHandIns: [{ assigneeId: "e1", submittedAt: null }, { assigneeId: "e2", submittedAt: null }],
        })] }
        state.logs = [transferred()]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("before one rolled back stands again", async () => {
        state.rows = { task: [task({ comments: [moved(["e1"], ["e2"]), moved(["e2"], ["e5"]), moved(["e5"], ["e2"], { rolledBack: true })] })] }
        state.logs = [transferred(), log("l2", "TRANSFER_TASK", "t1", { newAssigneeIds: ["e5", "e3"], removedIds: ["e2"] }, { createdAt: later }), log("b1", "ROLL_BACK", "t1", {}, { rollbackOfId: "l2", createdAt: later })]
        expect(await standing("l1")).toEqual({ state: "open" })
    })
})

describe("a salary changed", () => {
    const from = new Date("2026-11-30T22:00:00.000Z")
    const change = { id: "h2", userId: "e1", monthlyAmount: new Prisma.Decimal(12000), effectiveFrom: from, createdAt: at }
    const paid = (more: Row = {}) => person("e1", { salary: new Prisma.Decimal(12000), company: { timezone: "Africa/Cairo" }, SalaryChange: [change], finalSettlements: [], ...more })
    const edited = (more: Row = {}) => log("l1", "UPDATE_USER", "e1", { salary: { old: 10000, new: 12000 }, ...more })

    it("goes back from the same month, with what was set for later months kept", async () => {
        const january = new Date("2026-12-31T22:00:00.000Z")
        state.rows = {
            user: [paid()],
            salaryChange: [
                { id: "h0", userId: "e1", monthlyAmount: new Prisma.Decimal(9000), effectiveFrom: new Date("2026-08-31T21:00:00Z"), createdAt: new Date("2026-09-01") },
                { id: "h1", userId: "e1", monthlyAmount: new Prisma.Decimal(10000), effectiveFrom: january, createdAt: new Date("2026-12-10") },
                change,
            ],
        }
        state.logs = [edited()]
        expect(await shown("l1")).toMatchObject({ will: "UPDATE_SALARY", amount: "10000.00", month: "2026-12" })
        expect(await rollBack("l1")).toBeNull()
        const by = { userId: "e1", reason: "By mistake", createdById: "sa1" }
        expect(state.written).toEqual([
            { on: "salaryChange", add: [{ ...by, monthlyAmount: "9000", effectiveFrom: from }, { ...by, monthlyAmount: "10000", effectiveFrom: january }] },
            { on: "user", id: "e1", data: { salary: 10000 } },
        ])
        expect(state.logged[0]).toMatchObject({ entityType: "USER", before: { salary: 12000 }, after: { salary: 10000 } })
        expect(state.did).toEqual([{ locked: ["2026-12"] }, { recomputeFrom: ["e1", from] }])
    })

    it("isn't undone once its month is paid, it was changed again, or they've left", async () => {
        state.logs = [edited()]
        state.rows = { user: [paid()], payrollRun: [{ companyId: "c1", year: 2026, month: 12 }] }
        await closedAs("l1", "MONTH_PAID")
        state.rows = { user: [paid({ finalSettlements: [{ createdAt: later }] })] }
        await closedAs("l1", "MONTH_PAID")
        state.rows = { user: [paid({ salary: new Prisma.Decimal(13000) })] }
        await closedAs("l1", "CHANGED")
        state.rows = { user: [paid({ status: "ARCHIVED" })] }
        await closedAs("l1", "LEFT")
    })

    it("before one rolled back since has none to undo", async () => {
        state.rows = { user: [paid({ salary: new Prisma.Decimal(10000), SalaryChange: [{ ...change, monthlyAmount: new Prisma.Decimal(10000) }] })] }
        state.logs = [log("l0", "UPDATE_USER", "e1", { salary: { old: 9000, new: 10000 } }, { createdAt: new Date("2026-12-01") }), edited(), log("b1", "ROLL_BACK", "e1", {}, { rollbackOfId: "l1", createdAt: later })]
        await closedAs("l0", "CHANGED")
    })

    it("has a button only where the salary is all that changed", async () => {
        state.rows = { user: [paid()] }
        state.logs = [edited({ role: { old: "EMPLOYEE", new: "ADMIN" } })]
        expect(await standing("l1")).toBeUndefined()
    })
})

describe("a company's settings", () => {
    const company = (more: Row = {}) => ({ id: "c1", name: "Delta", nameAr: "دلتا", payrollCloseDay: null, payrollDay: 5, paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE", receiptsAsked: true, receiptFrom: new Prisma.Decimal(200), adminSettingsTabs: ["pay", "names"], ...more })
    const saved = (details: Row) => log("l1", "UPDATE_COMPANY", "c1", details)

    it("go back together, while each is as it was changed to", async () => {
        const details = { receiptsAsked: { old: false, new: true }, receiptFrom: { old: "0.00", new: "200.00" }, adminSettingsTabs: { old: ["pay"], new: ["names", "pay"] } }
        state.rows = { company: [company()] }
        state.logs = [saved(details)]
        expect(await shown("l1")).toMatchObject({ will: "UPDATE_COMPANY", name: "Delta", nameAr: "دلتا" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{ on: "company", id: "c1", data: { receiptsAsked: false, receiptFrom: "0.00", adminSettingsTabs: ["pay"] } }])
        expect(state.logged[0]).toMatchObject({ before: { receiptsAsked: true, receiptFrom: "200.00" }, after: { receiptsAsked: false, receiptFrom: "0.00" } })
        Object.assign(state, { written: [], logged: [] })
        state.rows = { company: [company({ receiptFrom: new Prisma.Decimal(300) })] }
        await closedAs("l1", "CHANGED")
    })

    it("put the company reports' switch back", async () => {
        state.logs = [saved({ companyReportsOn: { old: false, new: true } })]
        state.rows = { company: [company({ companyReportsOn: true })] }
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{ on: "company", id: "c1", data: { companyReportsOn: false } }])
    })

    it("have no button where something else changed with them", async () => {
        state.rows = { company: [company()] }
        for (const key of ["timezone", "payrollCloseDay", "cashAdvancesOn", "isBanned", "confirmHighRisk", "logoUrl", "taskRatingOptional"]) {
            state.logs = [saved({ receiptsAsked: { old: false, new: true }, [key]: { old: 1, new: 2 } })]
            expect(await standing("l1")).toBeUndefined()
        }
    })

    it("keep to the rules saving them asks for, with what was changed since", async () => {
        const policy = { salaryAdvanceMaxMonths: new Prisma.Decimal(2), salaryAdvanceMinServiceMonths: 3, salaryAdvanceOneOpen: true, salaryAdvanceInstallmentPercent: new Prisma.Decimal(10), debtsLimitPercent: new Prisma.Decimal(15), salaryAdvanceOverLimit: "BLOCK" }
        state.logs = [log("l1", "UPDATE_SALARY_ADVANCE_POLICY", "c1", { salaryAdvanceInstallmentPercent: { old: 20, new: 10 } })]
        state.rows = { company: [company(policy)] }
        await closedAs("l1", "CHANGED")
        state.rows = { company: [company({ ...policy, debtsLimitPercent: new Prisma.Decimal(25) })] }
        expect(await standing("l1")).toEqual({ state: "open" })

        state.logs = [saved({ appraisalTopForEveryone: { old: true, new: false } })]
        state.rows = { company: [company({ appraisalTopForEveryone: false, employeeAppraisal: false })] }
        await closedAs("l1", "CHANGED")
        state.rows = { company: [company({ appraisalTopForEveryone: false, employeeAppraisal: true })] }
        expect(await standing("l1")).toEqual({ state: "open" })

        state.logs = [saved({ costNamesFromListOnly: { old: true, new: false } })]
        state.rows = { company: [company({ costNamesFromListOnly: false })] }
        await closedAs("l1", "CHANGED")
        state.rows.listEntry = [{ companyId: "c1", kind: "COST_NAME", archivedAt: null }]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("keep payday after the month closes", async () => {
        state.rows = { company: [company({ payrollDay: 28, paydayNextMonth: false, payrollCloseDay: 25 })] }
        state.logs = [saved({ payrollDay: { old: 20, new: 28 } })]
        await closedAs("l1", "CHANGED")
    })
})
