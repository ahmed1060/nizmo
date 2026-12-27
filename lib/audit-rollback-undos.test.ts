import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@prisma/client"
import { requestAssigneeHandIns } from "./assignee-hand-ins"
import { ROLLBACK_ACTIONS, ROLLBACK_CLOSED, ROLLBACK_WILL } from "./rollback"
import { KNOWN_REFUSALS } from "./api-errors"
import { REFUSALS_AR } from "./api-errors-ar"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Rolling back what already had a way to undo it (LATER_CHANGES_PLAN.md
 * §7.66, PR 8): collection, a client's statements, reviews and ratings,
 * bonuses and deductions, and punches. What's the same for every act is
 * audit-rollback.test.ts's.
 */

type Row = Record<string, any>
const at = new Date("2026-12-20T10:00:00.000Z"), before = new Date("2026-12-19T10:00:00.000Z"), later = new Date("2026-12-21T10:00:00.000Z")
const state = {
    logs: [] as Row[], rows: {} as Record<string, Row[]>, written: [] as Row[], logged: [] as Row[], told: [] as Row[], did: [] as Row[],
    count: null as number | null, paidMonths: new Set<string>(), settled: false, costsPaid: false,
}

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) =>
    key === "OR" ? (want as Row[]).some(w => matches(row, w))
    : want instanceof Date ? row[key]?.getTime() === want.getTime()
    : want && typeof want === "object" ? ("in" in want ? want.in.includes(row[key]) : "not" in want ? row[key] !== want.not : true)
    : row[key] === want)
const table = (name: string) => ({
    findMany: async ({ where, distinct }: Row = {}) => {
        const found = (state.rows[name] ?? []).filter(row => matches(row, where))
        return distinct ? found.filter((row, i) => found.findIndex(other => other[distinct[0]] === row[distinct[0]]) === i) : found
    },
    updateMany: async ({ where, data }: Row) => {
        const found = (state.rows[name] ?? []).filter(row => matches(row, where))
        state.written.push({ on: name, ids: found.map(row => row.id), data })
        return { count: state.count ?? found.length }
    },
    update: async ({ where, data }: Row) => { state.written.push({ on: name, ids: [where.id], data }) },
})
const db: any = {
    ...Object.fromEntries(["client", "taskCost", "clientExpense", "issuedClientStatement", "task", "obligation", "user", "salaryAdjustment", "payrollRun", "finalSettlement", "attendancePunch", "attendanceImport", "expense"].map(name => [name, table(name)])),
    auditLog: {
        findUnique: async ({ where }: Row) => state.logs.find(l => where.id ? l.id === where.id : l.rollbackOfId === where.rollbackOfId) ?? null,
        findMany: async ({ where }: Row) => state.logs.filter(l => matches(l, where)).sort((a, b) => a.createdAt - b.createdAt),
    },
    $queryRaw: async () => [],
    $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/fresh-code", () => ({ assertFreshCode: async () => {} }))
vi.mock("@/lib/services/client-expense.service", () => ({ lockExpenseClient: async () => ({ companyId: "c1", archivedAt: null }) }))
vi.mock("@/lib/services/client-statement.service", () => ({ statementIssueOrder: [{ issuedAt: "desc" }, { id: "desc" }] }))
vi.mock("@/lib/services/expense-payslip.service", () => ({ ExpensePayslipService: { lock: async () => {} } }))
vi.mock("@/lib/services/attendance-lock", () => ({
    lockMonths: async () => {}, lockPunchMonthsOf: async () => [],
    punchMonthsOf: async (_tx: unknown, _company: string, punches: Row[]) => punches.map(p => [p.local.slice(0, 7)]),
    settledPunches: async (_tx: unknown, _company: string, punches: Row[]) => punches.map(() => state.settled),
    lockedMonths: async (_tx: unknown, _company: string, months: string[]) => new Set(months.filter(m => state.paidMonths.has(m))),
}))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async (...args: unknown[]) => { state.did.push({ recompute: args }) } }))
vi.mock("@/lib/services/attendance-punch.service", () => ({
    withdrawPunch: async (_tx: unknown, id: string, reason: string, by: string) => { state.did.push({ withdrawPunch: [id, reason, by] }); return { companyId: "c1", userId: "e1", at: "2026-12-18T08:05:00", on: "2026-12-17" } },
    withdrawImport: async (_tx: unknown, id: string, reason: string, by: string) => { state.did.push({ withdrawImport: [id, reason, by] }); return { companyId: "c1", fileName: "december.xlsx", punches: 2, on: "2026-12-17" } },
}))
vi.mock("@/lib/services/issued-statement.service", () => ({
    deleteStatement: async (_tx: unknown, copy: Row) => { state.did.push({ deleteStatement: copy }) },
    unapproveStatement: async (_tx: unknown, id: string, by: Row) => { state.did.push({ unapproveStatement: [id, by.id, by.reason] }) },
}))
vi.mock("@/lib/services/salary.service", () => ({ SalaryService: { takeOffMonth: async (_tx: unknown, row: Row, outcome: string) => { state.did.push({ takeOffMonth: [row.id, outcome] }) } } }))
vi.mock("@/lib/services/task.service", () => ({ TaskService: { approvalUndone: async () => ({ paid: state.costsPaid, reset: { ratingDue: false, ratingOptional: false, completedUnratedAt: null } }) } }))
vi.mock("@/lib/services/rating.service", () => ({ RatingService: { takeBack: async (_tx: unknown, kind: string, id: string) => { state.did.push({ takeBack: [kind, id] }) } } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: {
    notify: async (to: string, type: string, said: Row) => { state.told.push({ to: [to], type, key: said.key }) },
    notifyMany: async (to: string[], type: string, said: Row) => { state.told.push({ to, type, key: said.key }) },
} }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...rest }: Row) => { state.logged.push({ action, entityType, entityId, inTx: tx === db, ...rest }) } } }))

const mona = { id: "e1", companyId: "c1", firstName: "Mona", lastName: "Hany", firstNameAr: null, lastNameAr: null }
const delta = { id: "v1", companyId: "c1", name: "Delta", nameAr: "دلتا" }
const log = (id: string, action: string, entityId: string, details: Row = {}, more: Row = {}) => ({ id, action, entityId, details, createdAt: at, rollbackOfId: null, ...more })
const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Super Admin" } }

beforeEach(() => { Object.assign(state, { logs: [], rows: {}, written: [], logged: [], told: [], did: [], count: null, paidMonths: new Set(), settled: false, costsPaid: false }) })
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
    expect([state.written, state.did, state.logged]).toEqual([[], [], []])
}

describe("the words for it", () => {
    it("are there for every act and every reason, in both languages", () => {
        for (const words of [en, ar] as Row[]) {
            expect(ROLLBACK_WILL.filter(will => !words[`rollback_will_${will}`])).toEqual([])
            expect(ROLLBACK_CLOSED.filter(why => !words[`rollback_closed_${why}`])).toEqual([])
            expect(ROLLBACK_ACTIONS.filter(action => !words[`audit_action_${action}`])).toEqual([])
        }
        expect(ROLLBACK_CLOSED.filter(why => !KNOWN_REFUSALS[`ROLLBACK_${why}`] || !REFUSALS_AR[`ROLLBACK_${why}`])).toEqual([])
    })

    it("belong to one kind of act each", async () => {
        const { ROLLBACK_KINDS } = await import("./services/rollback.service")
        expect(ROLLBACK_KINDS.flatMap(k => k.actions).sort()).toEqual([...ROLLBACK_ACTIONS].sort())
    })
})

describe("collection", () => {
    const charge = (id: string, more: Row = {}) => ({ id, taskId: `t-${id}`, amount: new Prisma.Decimal(100), serviceFee: new Prisma.Decimal(20), collectedAt: at, collectedById: "a1", task: { clientId: "v1" }, ...more })
    const collected = () => {
        state.rows = { client: [delta], taskCost: [charge("k1"), charge("k2")] }
        state.logs = [log("l1", "COLLECT_CHARGES", "v1", { count: 2, amount: 240, costIds: ["k1", "k2"] })]
    }

    it("makes every charge collected together due again", async () => {
        collected()
        expect(await standing("l1")).toEqual({ state: "open" })
        expect(await shown("l1")).toMatchObject({ will: "COLLECT_CHARGES", charges: 2, amount: "240.00", name: "Delta", nameAr: "دلتا" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{ on: "taskCost", ids: ["k1", "k2"], data: { collectedAt: null, collectedById: null } }])
        expect(state.logged).toEqual([expect.objectContaining({
            action: "ROLL_BACK", entityType: "CLIENT", entityId: "v1", inTx: true, superAdminId: "sa1", rollbackOfId: "l1",
            details: { companyId: "c1", count: 2, amount: 240, costIds: ["k1", "k2"], rolledBack: "COLLECT_CHARGES", reason: "By mistake" },
        })])
    })

    it("isn't undone in part, nor where one was collected again since", async () => {
        collected()
        state.rows.taskCost[1] = charge("k2", { collectedAt: null })
        await closedAs("l1", "CHANGED")
        collected()
        state.logs.push(log("l2", "COLLECT_CHARGES", "v1", { costIds: ["k2"] }, { createdAt: later }))
        await closedAs("l1", "CHANGED")
    })

    it("isn't undone where one moved with its task and was collected for another client", async () => {
        collected()
        state.rows.taskCost[1] = charge("k2", { task: { clientId: "v2" } })
        await closedAs("l1", "CHANGED")
    })

    it("writes nothing more where one changed as it was written", async () => {
        collected()
        state.count = 1
        expect(await rollBack("l1")).toBe("ROLLBACK_CHANGED")
        expect(state.logged).toEqual([])
    })

    it("has no button on an entry that doesn't say which charges", async () => {
        collected()
        state.logs[0].details = { count: 2 }
        expect(await standing("l1")).toBeUndefined()
        expect(await rollBack("l1")).toBe("ROLLBACK_NOT_OFFERED")
    })

    it("makes a client expense due again, still on its statement", async () => {
        state.rows = { clientExpense: [{ id: "x1", companyId: "c1", clientId: "v1", amount: new Prisma.Decimal(100), fee: new Prisma.Decimal(20), spentOn: at, purpose: "Stamp", approvedAt: before, issuedAt: before, issuedStatementId: "s1", collectedAt: at, updatedAt: at, client: delta }] }
        state.logs = [log("l1", "COLLECT_CLIENT_EXPENSE", "x1")]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{ on: "clientExpense", ids: ["x1"], data: { collectedAt: null } }])
        state.rows.clientExpense[0].collectedAt = null
        Object.assign(state, { written: [], logged: [] })
        await closedAs("l1", "CHANGED")
    })
})

describe("a client's statement", () => {
    const copy = (id: string, more: Row = {}) => ({ id, clientId: "v1", approvedAt: null, statement: { period: { from: "2026-11-01", to: "2026-11-30" } }, client: delta, ...more })

    it("issued is deleted, while it's the latest", async () => {
        state.rows = { issuedClientStatement: [copy("s2"), copy("s1")] }
        state.logs = [log("l1", "ISSUE_CLIENT_STATEMENT", "s1"), log("l2", "ISSUE_CLIENT_STATEMENT", "s2")]
        await closedAs("l1", "STATEMENT_LATER")
        expect(await shown("l2")).toMatchObject({ will: "ISSUE_CLIENT_STATEMENT", date: "2026-11-01", dateTo: "2026-11-30", name: "Delta" })
        expect(await rollBack("l2")).toBeNull()
        expect(state.did).toEqual([{ deleteStatement: { id: "s2", clientId: "v1", companyId: "c1" } }])
        expect(state.logged[0]).toMatchObject({ entityType: "CLIENT_STATEMENT", entityId: "s2", rollbackOfId: "l2" })
    })

    it("issued isn't once it's approved, or something on it is collected", async () => {
        state.rows = { issuedClientStatement: [copy("s1", { approvedAt: at })] }
        state.logs = [log("l1", "ISSUE_CLIENT_STATEMENT", "s1")]
        await closedAs("l1", "STATEMENT_APPROVED")
        state.rows = { issuedClientStatement: [copy("s1")], clientExpense: [{ id: "x1", issuedStatementId: "s1", collectedAt: at }] }
        await closedAs("l1", "STATEMENT_COLLECTED")
        state.rows = {}
        await closedAs("l1", "GONE")
    })

    it("approved goes back to waiting, with the reason; only its latest approval", async () => {
        state.rows = { issuedClientStatement: [copy("s1", { approvedAt: at })] }
        state.logs = [log("l1", "APPROVE_CLIENT_STATEMENT", "s1"), log("l2", "APPROVE_CLIENT_STATEMENT", "s1", {}, { createdAt: later })]
        await closedAs("l1", "CHANGED")
        expect(await rollBack("l2")).toBeNull()
        expect(state.did).toEqual([{ unapproveStatement: ["s1", "sa1", "By mistake"] }])
    })
})

describe("a review", () => {
    const handedIn = [{ assigneeId: "e1", submittedAt: before.toISOString() }]
    const work = (more: Row = {}) => ({
        id: "w1", companyId: "c1", title: "Fix the gate", status: "AWAITING_RATING", difficulty: 3, ratingDue: true, completedUnratedAt: null, assigneeHandIns: handedIn, updatedAt: at,
        assignees: [mona], ratings: [], nestedFinishedAt: null, nestedUnder: null, formerAssignees: [], ...more,
    })
    const approvedTask = (more: Row = {}) => {
        state.rows = { task: [work(more)] }
        state.logs = [log("l1", "REVIEW_TASK", "w1", { oldStatus: "PENDING_CONFIRMATION", newStatus: "AWAITING_RATING" })]
    }

    it("approving a task is undone as it was handed in, and its people are told", async () => {
        approvedTask()
        expect(await shown("l1")).toMatchObject({ will: "APPROVE_TASK", purpose: "Fix the gate", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.written).toEqual([{ on: "task", ids: ["w1"], data: { status: "PENDING_CONFIRMATION", lastStatusUpdateBy: "SUPER_ADMIN Super Admin", ratingDue: false, ratingOptional: false, completedUnratedAt: null } }])
        expect(state.logged[0]).toMatchObject({ entityType: "TASK", before: { status: "AWAITING_RATING" }, after: { status: "PENDING_CONFIRMATION" }, details: { rolledBack: "REVIEW_TASK", reason: "By mistake" } })
        expect(state.told).toEqual([{ to: ["e1"], type: "TASK_ROLLED_BACK", key: "notice_work_review_rolled_back" }])
    })

    it.each([
        ["COSTS_PAID", { costsPaid: true }, {}], ["RATED", {}, { status: "COMPLETED", ratings: [{ userId: "e1", workCompletedAt: null }] }],
        ["GROUP_FINISHED", {}, { nestedUnder: { nestedFinishedAt: at } }], ["CHANGED", {}, { status: "IN_PROGRESS" }],
    ])("of a task isn't once it moved on: %s", async (why, also, more) => {
        approvedTask(more)
        Object.assign(state, also)
        await closedAs("l1", why)
    })

    it.each([
        ["task", "REVIEW_TASK", { oldStatus: "PENDING_CONFIRMATION", newStatus: "AWAITING_RATING" }, "UPDATE_TASK_DETAILS", { assigneeIds: ["e2"] }],
        ["obligation", "UPDATE_OBLIGATION", { status: { from: "PENDING_CONFIRMATION", to: "AWAITING_RATING" } }, "UPDATE_OBLIGATION", { assigneesAdded: ["e2"], assigneesRemoved: ["e1"] }],
    ])("of a %s isn't undone once it's given to someone who never handed it in", async (table, review, decided, given, people) => {
        const eman = { ...mona, id: "e2" }
        state.rows = { [table]: [work({ assignees: [eman] })] }
        state.logs = [log("l1", review, "w1", decided), log("l2", given, "w1", people, { createdAt: later })]
        await closedAs("l1", "CHANGED")
        // Approved with no hand-in kept, as before each person had one, it's undone.
        state.logs = [{ ...state.logs[1], createdAt: before }, state.logs[0]]
        expect(await standing("l1")).toEqual({ state: "open" })
        state.logs = [log("l1", review, "w1", decided)]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    it("has a button only on work that was handed in, and on its latest", async () => {
        approvedTask()
        state.logs = [log("l0", "REVIEW_TASK", "w1", { oldStatus: "REJECTED", newStatus: "APPROVED" }), ...state.logs, log("l2", "REVIEW_TASK", "w1", { oldStatus: "PENDING_CONFIRMATION", newStatus: "AWAITING_RATING" }, { createdAt: later })]
        expect(await standing("l0")).toBeUndefined()
        expect(await standing("l1")).toEqual({ state: "closed", why: "CHANGED" })
        expect(await standing("l2")).toEqual({ state: "open" })
    })

    it("rejecting is undone with the hand-ins as they were", async () => {
        state.rows = { task: [work({ status: "REJECTED", ratingDue: false, assigneeHandIns: requestAssigneeHandIns(handedIn, ["e1"]) })] }
        state.logs = [log("l1", "REVIEW_TASK", "w1", { oldStatus: "PENDING_CONFIRMATION", newStatus: "REJECTED" })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ status: "PENDING_CONFIRMATION", lastStatusUpdateBy: "SUPER_ADMIN Super Admin", assigneeHandIns: handedIn })
        // Someone put on it since: it isn't as the rejection left it.
        Object.assign(state, { written: [], logged: [], told: [] })
        state.rows.task[0].assignees = [mona, { ...mona, id: "e2" }]
        await closedAs("l1", "CHANGED")
    })

    it("of an obligation is a change to its status and nothing else", async () => {
        state.rows = { obligation: [work()] }
        const decided = (to: string, more: Row = {}) => ({ status: { from: "PENDING_CONFIRMATION", to }, ...more })
        state.logs = [
            log("l1", "UPDATE_OBLIGATION", "w1", decided("AWAITING_RATING")),
            log("l2", "UPDATE_OBLIGATION", "w1", { attachmentsAdded: ["a.pdf"] }, { createdAt: later }),
            log("l3", "UPDATE_OBLIGATION", "w1", decided("IN_PROGRESS", { rejectionReason: "Blurred" }), { createdAt: before }),
            log("l4", "UPDATE_OBLIGATION", "w1", decided("AWAITING_RATING", { assigneesAdded: ["e2"] }), { createdAt: before }),
        ]
        for (const id of ["l2", "l3", "l4"]) expect(await standing(id)).toBeUndefined()
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0]).toEqual({ on: "obligation", ids: ["w1"], data: { status: "PENDING_CONFIRMATION", lastStatusUpdateBy: "SUPER_ADMIN Super Admin", ratingDue: false, completedUnratedAt: null } })
    })

    it("of an obligation isn't the latest once it was returned, or decided again with something else", async () => {
        state.rows = { obligation: [work()] }
        const status = { from: "PENDING_CONFIRMATION", to: "AWAITING_RATING" }
        state.logs = [
            log("l1", "UPDATE_OBLIGATION", "w1", { status }),
            log("l2", "UPDATE_OBLIGATION", "w1", { attachmentsAdded: ["a.pdf"] }, { createdAt: later }),
        ]
        expect(await standing("l1")).toEqual({ state: "open" })
        state.logs[1].details = { status, attachmentsAdded: ["a.pdf"] }
        await closedAs("l1", "CHANGED")
        expect(await standing("l2")).toBeUndefined()
        state.logs[1] = log("l2", "REVERT_OBLIGATION", "w1", { newStatus: "IN_PROGRESS" }, { createdAt: later })
        await closedAs("l1", "CHANGED")
    })

    it("rejecting an obligation takes its reason away", async () => {
        state.rows = { obligation: [work({ status: "REJECTED", ratingDue: false, assigneeHandIns: requestAssigneeHandIns(handedIn, ["e1"]) })] }
        state.logs = [log("l1", "UPDATE_OBLIGATION", "w1", { status: { from: "PENDING_CONFIRMATION", to: "REJECTED" }, rejectionReason: "Blurred" })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toMatchObject({ rejectionReason: null, rejectedAt: null, rejectedById: null, assigneeHandIns: handedIn })
    })

    it("takes back the points an approval gave by itself", async () => {
        state.rows = { obligation: [work({ status: "COMPLETED", ratingDue: false })] }
        state.logs = [log("l1", "UPDATE_OBLIGATION", "w1", { status: { from: "PENDING_CONFIRMATION", to: "COMPLETED" } })]
        state.rows.user = [{ id: "e1" }]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[1]).toEqual({ on: "user", ids: ["e1"], data: { totalDifficultyPoints: { decrement: 3 } } })
        expect(state.logged[0].details).toMatchObject({ pointsDeducted: 3 })
    })

    it("a rating is taken back, and the work waits for one again", async () => {
        const ratings = [{ userId: "e1", points: 8 }]
        state.rows = { task: [work({ status: "COMPLETED", ratings: [{ userId: "e1", workCompletedAt: null }] })] }
        state.logs = [log("l1", "RATE_TASK", "w1", { ratings })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toEqual([{ takeBack: ["TASK", "w1"] }])
        expect(state.written).toEqual([{ on: "task", ids: ["w1"], data: { status: "AWAITING_RATING", lastStatusUpdateBy: "SUPER_ADMIN Super Admin" } }])
        expect(state.logged[0].details).toMatchObject({ ratings, rolledBack: "RATE_TASK" })
        expect(state.told).toEqual([{ to: ["e1"], type: "TASK_ROLLED_BACK", key: "notice_work_rating_rolled_back" }])
    })

    it("a rating of work completed before it leaves it completed, and one gone isn't undone", async () => {
        state.rows = { obligation: [work({ status: "ARCHIVED", ratings: [{ userId: "e1", workCompletedAt: before }] })] }
        state.logs = [log("l1", "RATE_OBLIGATION", "w1", { ratings: [] })]
        expect(await rollBack("l1")).toBeNull()
        expect(state.written[0].data).toEqual({ completedUnratedAt: before, lastStatusUpdateBy: "SUPER_ADMIN Super Admin" })
        Object.assign(state, { written: [], logged: [], did: [], rows: { obligation: [work({ status: "IN_PROGRESS" })] } })
        await closedAs("l1", "CHANGED")
    })
})

describe("a bonus or a deduction", () => {
    const adjustment = (more: Row = {}) => ({ id: "j1", userId: "e1", type: "BONUS", amount: new Prisma.Decimal(2), unit: "DAYS", reason: "Eid", status: "ACTIVE", month: 12, year: 2026, createdAt: at, updatedAt: at, user: mona, ...more })
    beforeEach(() => {
        state.rows = { salaryAdjustment: [adjustment()] }
        state.logs = [log("l1", "ADD_BONUS", "e1", { adjId: "j1" })]
    })

    it("comes off its month, and they're told", async () => {
        expect(await shown("l1")).toMatchObject({ will: "ADD_BONUS", purpose: "Eid", days: 2, month: "2026-12", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toEqual([{ takeOffMonth: ["j1", "ROLLED_BACK"] }])
        expect(state.told).toEqual([{ to: ["e1"], type: "BONUS_ADDED", key: "notice_bonus_rolled_back" }])
        state.rows = { salaryAdjustment: [adjustment({ unit: "EGP", amount: new Prisma.Decimal(500) })] }
        const item = await shown("l1")
        expect([item.amount, item.days]).toEqual(["500.00", undefined])
    })

    it("is in the month a settlement paid, wherever the company was then", async () => {
        const { settledMonthsOf } = await import("./services/rollback-money")
        // The end of 31 October in Cairo, in Dubai, in London and in New York.
        for (const end of ["2026-10-31T21:59:59.999Z", "2026-10-31T19:59:59.999Z", "2026-10-31T23:59:59.999Z", "2026-11-01T03:59:59.999Z"]) expect(settledMonthsOf(new Date(end)), end).toEqual(["2026-10"])
        expect(settledMonthsOf(new Date("2026-11-01T21:59:59.999Z"))).toEqual(["2026-11"])
        // 1 October in Kiritimati, or 30 September in Honolulu: either may be the one.
        expect(settledMonthsOf(new Date("2026-10-01T09:59:59.999Z"))).toEqual(["2026-09", "2026-10"])
    })

    it("doesn't once its payroll is approved, a final settlement counted it, or it was undone", async () => {
        state.rows.payrollRun = [{ companyId: "c1", month: 12, year: 2026, status: "APPROVED" }]
        await closedAs("l1", "MONTH_PAID")
        const left = (createdAt: Date) => ({ userId: "e1", companyId: "c1", lastWorkingDay: new Date("2026-12-15T21:59:59.999Z"), createdAt })
        state.rows = { salaryAdjustment: [adjustment()], finalSettlement: [left(later)] }
        await closedAs("l1", "MONTH_PAID")
        // Added after it, for someone taken back on, it's the payroll's.
        state.rows.finalSettlement = [left(before)]
        expect(await standing("l1")).toEqual({ state: "open" })
        state.rows = { salaryAdjustment: [adjustment({ status: "REVERSED" })] }
        await closedAs("l1", "CHANGED")
    })
})

describe("punches", () => {
    const punch = (id: string, more: Row = {}) => ({ id, companyId: "c1", userId: "e1", punchAtLocal: new Date("2026-12-18T08:05:00Z"), voidedAt: null, user: mona, importId: null, ...more })

    it("one added by hand is withdrawn, and its days worked out again", async () => {
        state.rows = { attendancePunch: [punch("p1")] }
        state.logs = [log("l1", "ADD_ATTENDANCE_PUNCH", "p1")]
        expect(await shown("l1")).toMatchObject({ will: "ADD_ATTENDANCE_PUNCH", date: "2026-12-18", time: "08:05", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toEqual([{ withdrawPunch: ["p1", "By mistake", "sa1"] }, { recompute: ["c1", "2026-12-17", ["e1"]] }])
    })

    it("one isn't once its month is paid, a settlement counted its day, or it was withdrawn", async () => {
        state.rows = { attendancePunch: [punch("p1")] }
        state.logs = [log("l1", "ADD_ATTENDANCE_PUNCH", "p1")]
        state.paidMonths = new Set(["2026-12"])
        await closedAs("l1", "MONTH_PAID")
        Object.assign(state, { paidMonths: new Set(), settled: true })
        await closedAs("l1", "MONTH_PAID")
        state.settled = false
        state.rows = { attendancePunch: [punch("p1", { voidedAt: later })] }
        await closedAs("l1", "CHANGED")
    })

    it("a file's are withdrawn together, and its months are asked as the dialog opens", async () => {
        state.rows = {
            attendanceImport: [{ id: "f1", companyId: "c1", fileName: "december.xlsx", voidedAt: null }],
            attendancePunch: [punch("p1", { importId: "f1" }), punch("p2", { importId: "f1", punchAtLocal: new Date("2026-12-19T08:05:00Z") })],
        }
        state.logs = [log("l1", "IMPORT_ATTENDANCE_PUNCHES", "f1")]
        expect(await shown("l1")).toMatchObject({ purpose: "december.xlsx", punches: 2, date: "2026-12-18", dateTo: "2026-12-19" })
        state.paidMonths = new Set(["2026-12"])
        expect(await standing("l1")).toEqual({ state: "open" })
        expect(await rollBack("l1")).toBe("ROLLBACK_MONTH_PAID")
        state.paidMonths = new Set()
        expect(await rollBack("l1")).toBeNull()
        expect(state.did).toEqual([{ withdrawImport: ["f1", "By mistake", "sa1"] }, { recompute: ["c1", "2026-12-17"] }])
    })
})
