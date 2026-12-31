import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@prisma/client"

/**
 * Rolling back money by a movement the other way (LATER_CHANGES_PLAN.md
 * §7.66, PR 9): an expense or a task's cost paid back, custody given,
 * returned, corrected, settled or moved, and a cash account added to or
 * adjusted. What's the same for every act is audit-rollback.test.ts's.
 */

type Row = Record<string, any>
const at = new Date("2026-12-20T10:00:00.000Z"), later = new Date("2026-12-21T10:00:00.000Z"), day = new Date("2026-12-24T00:00:00Z")
const state = { logs: [] as Row[], rows: {} as Record<string, Row[]>, written: [] as Row[], logged: [] as Row[], told: [] as Row[], locks: [] as string[] }

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) =>
    key === "OR" ? want.some((one: Row) => matches(row, one))
    : want instanceof Date ? row[key]?.getTime() === want.getTime()
    : want && typeof want === "object" ? ("in" in want ? want.in.includes(row[key]) : "lt" in want ? row[key] < want.lt : "lte" in want ? !!row[key] && row[key] <= want.lte : true)
    : (row[key] ?? null) === want)
const rowsOf = (name: string, where?: Row) => (state.rows[name] ?? []).filter(row => matches(row, where))
const table = (name: string) => ({
    findMany: async ({ where }: Row = {}) => rowsOf(name, where),
    findFirst: async ({ where }: Row = {}) => rowsOf(name, where)[0] ?? null,
    create: async ({ data }: Row) => { state.written.push({ on: name, add: data }) },
    createMany: async ({ data }: Row) => { state.written.push(...data.map((add: Row) => ({ on: name, add }))) },
    update: async ({ where, data }: Row) => { state.written.push({ on: name, id: where.id, data }) },
    updateMany: async ({ where, data }: Row) => { state.written.push({ on: name, where, data }); return { count: rowsOf(name, where).length } },
    deleteMany: async ({ where }: Row) => { state.written.push({ on: name, gone: where.id }); return { count: rowsOf(name, where).length } },
})
const sum = (rows: Row[]) => rows.reduce((total, row) => total + Number(row.amount), 0)
const db: any = {
    ...Object.fromEntries(["expense", "task", "client", "user"].map(name => [name, table(name)])),
    cashAdvanceEntry: {
        ...table("cashAdvanceEntry"),
        aggregate: async ({ where }: Row) => ({ _sum: { amount: sum(rowsOf("cashAdvanceEntry", where)) } }),
        groupBy: async ({ where }: Row) => {
            const parts = new Map<string, Row[]>()
            for (const row of rowsOf("cashAdvanceEntry", where)) {
                const key = JSON.stringify([row.companyId, row.userId, row.forTaskId, row.forClientId])
                parts.set(key, [...(parts.get(key) ?? []), row])
            }
            return [...parts.values()].map(rows => ({ companyId: rows[0].companyId, userId: rows[0].userId, forTaskId: rows[0].forTaskId, forClientId: rows[0].forClientId, _sum: { amount: sum(rows) } }))
        },
    },
    cashAccount: {
        findFirst: async ({ where }: Row) => rowsOf("cashAccount", where)[0] ?? null,
        update: async ({ where, data }: Row) => {
            const account = rowsOf("cashAccount", where)[0]
            return { ...account, balance: account.balance.plus(data.balance.increment) }
        },
    },
    cashAccountMovement: table("cashAccountMovement"),
    auditLog: {
        findUnique: async ({ where }: Row) => state.logs.find(l => where.id ? l.id === where.id : l.rollbackOfId === where.rollbackOfId) ?? null,
        findMany: async ({ where }: Row) => state.logs.filter(l => matches(l, where)).sort((a, b) => a.createdAt - b.createdAt),
        findFirst: async ({ where }: Row) => state.logs.filter(l => matches(l, where)).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null,
    },
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => { state.locks.push([/"(\w+)"/.exec(sql.join("?"))?.[1] ?? /\w+\(/.exec(sql.join("?"))?.[0], values[0]].join(" ")); return [] },
    $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/fresh-code", () => ({ assertFreshCode: async () => {} }))
vi.mock("@/lib/services/filter-zone", () => ({ filterTimeZone: async () => "Africa/Cairo" }))
vi.mock("@/lib/time", async original => ({ ...await original<object>(), calendarDateStr: () => "2026-12-24" }))
vi.mock("@/lib/services/cost-receipts", () => ({ uploadedHere: async () => null }))
vi.mock("@/lib/services/costs-query", () => ({ owedTo: async () => [] }))
vi.mock("@/lib/services/company-package", () => ({ companyHasModule: async () => true }))
vi.mock("@/lib/services/client-expense.service", () => ({ lockExpenseClient: async () => null }))
vi.mock("@/lib/services/client-statement.service", () => ({ statementIssueOrder: [] }))
vi.mock("@/lib/services/expense-payslip.service", () => ({ ExpensePayslipService: { lock: async () => { state.locks.push("payroll") } } }))
vi.mock("@/lib/services/attendance-lock", () => ({ lockMonths: async () => {}, lockPunchMonthsOf: async () => [], punchMonthsOf: async () => [], settledPunches: async () => [], lockedMonths: async () => new Set() }))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async () => {} }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notifyMany: async (to: string[], type: string, said: Row, item: string) => { state.told.push({ to, type, key: said.key, item }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...rest }: Row) => { state.logged.push({ action, entityType, entityId, inTx: tx === db, ...rest }) } } }))

const money = (amount: number) => new Prisma.Decimal(amount)
const company = { cashAdvancesAllowed: true, cashAdvancesOn: true, cashAdvancesForPurposes: true }
const person = (id: string, more: Row = {}) => ({ id, companyId: "c1", status: "ACTIVE", firstName: id === "e1" ? "Mona" : "Ali", lastName: "Hany", firstNameAr: null, lastNameAr: null, company, ...more })
const log = (id: string, action: string, entityId: string, details: Row = {}, more: Row = {}) => ({ id, action, entityId, details, links: null, createdAt: at, rollbackOfId: null, ...more })
const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Super Admin" } }

beforeEach(() => { Object.assign(state, { logs: [], rows: {}, written: [], logged: [], told: [], locks: [] }) })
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
const added = (name: string) => state.written.filter(w => w.on === name && w.add).map(w => ({ ...w.add, amount: Number(w.add.amount) }))

describe("an expense paid back", () => {
    const expense = (more: Row = {}) => ({
        id: "x1", companyId: "c1", userId: "e1", taskCostId: null, taskCost: null, amount: money(150), spentOn: new Date("2026-12-18"), purpose: "Taxi",
        status: "PAID", payWay: "CUSTODY", fromCustody: money(100), finalSettlementId: null, updatedAt: at, user: person("e1"), company, ...more,
    })
    const paid = (way: string, id = "l1", more: Row = {}) => log(id, "PAY_EXPENSE", "x1", { way }, more)

    it("is due again, and what came from custody goes back to it", async () => {
        state.rows = { expense: [expense()] }
        state.logs = [paid("CUSTODY")]
        expect(await shown("l1")).toMatchObject({ will: "PAY_EXPENSE", purpose: "Taxi", amount: "150.00", date: "2026-12-18", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ companyId: "c1", userId: "e1", kind: "SPENT", amount: 100, date: day, note: "By mistake", expenseId: "x1", recordedById: "sa1", recordedByName: "Super Admin" }])
        expect(state.written.at(-1)).toEqual({
            on: "expense", where: { id: "x1", status: "PAID", updatedAt: at },
            data: { status: "APPROVED", payWay: null, paidAt: null, paidById: null, fromCustody: null, payslipYear: null, payslipMonth: null },
        })
        expect(state.logged).toEqual([{
            action: "ROLL_BACK", entityType: "EXPENSE", entityId: "x1", inTx: true, superAdminId: "sa1", rollbackOfId: "l1",
            before: { status: "PAID", way: "CUSTODY" }, after: { status: "APPROVED", way: null },
            details: { companyId: "c1", forUserId: "e1", amount: "150.00", fromCustody: "100.00", rolledBack: "PAY_EXPENSE", reason: "By mistake" },
        }])
        expect(state.told).toEqual([{ to: ["e1"], type: "EXPENSE_RESULT", key: "notice_expense_payment_rolled_back", item: "x1" }])
        // As paying takes them: payroll's, then the company, then whose custody it is.
        expect(state.locks.slice(0, 2)).toEqual(["payroll", "Company c1"])
    })

    it("in cash moves no custody", async () => {
        state.rows = { expense: [expense({ payWay: "CASH", fromCustody: null })] }
        state.logs = [paid("CASH")]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([])
        expect(state.told).toHaveLength(1)
    })

    it("comes off a payslip until its payroll is approved, and nobody's told", async () => {
        state.logs = [paid("PAYSLIP")]
        state.rows = { expense: [expense({ status: "PAID", payWay: "PAYSLIP", fromCustody: null })] }
        await closedAs("l1", "MONTH_PAID")
        state.rows = { expense: [expense({ status: "APPROVED", payWay: "PAYSLIP", fromCustody: null })] }
        expect((await shown("l1")).will).toBe("PAY_EXPENSE_PAYSLIP")
        expect(await rollBack("l1")).toBeNull()
        expect(state.told).toEqual([])
    })

    it.each([
        ["SETTLEMENT", { payWay: "SETTLEMENT", finalSettlementId: "s1" }], ["CHANGED", { status: "APPROVED", payWay: null }],
        ["CHANGED", { payWay: "CASH" }], ["LEFT", { user: person("e1", { status: "ARCHIVED" }) }],
    ])("isn't undone once it's %s", async (why, more) => {
        state.rows = { expense: [expense(more)] }
        state.logs = [paid("CUSTODY")]
        await closedAs("l1", why)
    })

    it("is undone by its latest payment only, and one a settlement paid has no button", async () => {
        state.rows = { expense: [expense({ payWay: "CASH", fromCustody: null })] }
        state.logs = [paid("CASH"), paid("CASH", "l2", { createdAt: later })]
        expect(await standing("l1")).toEqual({ state: "closed", why: "CHANGED" })
        expect(await standing("l2")).toEqual({ state: "open" })
        state.logs = [paid("SETTLEMENT")]
        expect(await standing("l1")).toBeUndefined()
    })

    it("from custody isn't undone while custody is off, and in cash alone it is", async () => {
        const off = { ...company, cashAdvancesOn: false }
        state.rows = { expense: [expense({ company: off })] }
        state.logs = [paid("CUSTODY")]
        await closedAs("l1", "CUSTODY_OFF")
        state.rows = { expense: [expense({ company: off, payWay: "CASH", fromCustody: null })] }
        state.logs = [paid("CASH")]
        expect(await standing("l1")).toEqual({ state: "open" })
    })

    describe("for a task", () => {
        const cost = (task: Row = {}, more: Row = {}) => expense({ taskCostId: "k1", taskCost: { taskId: "t1", task: { status: "COMPLETED", paymentStatus: "PAID", ratingDue: true, memberPaymentStatus: { e1: "PAID", e2: "PAID" }, ratings: [], ...task } }, ...more })

        it("can be paid again, with its share and its task unpaid", async () => {
            state.rows = { expense: [cost()] }
            state.logs = [paid("CUSTODY")]
            expect((await shown("l1")).will).toBe("PAY_TASK_COST")
            expect(await rollBack("l1")).toBeNull()
            expect(added("cashAdvanceEntry")).toMatchObject([{ kind: "SPENT", amount: 100, taskId: "t1" }])
            expect(state.written).toContainEqual({ on: "cashAdvanceEntry", where: { expenseId: "x1" }, data: { taskId: "t1" } })
            expect(state.written).toContainEqual({ on: "expense", gone: "x1" })
            expect(state.written.at(-1)).toEqual({ on: "task", id: "t1", data: { memberPaymentStatus: { e1: "PENDING_PAYMENT", e2: "PAID" }, paymentStatus: "PENDING_PAYMENT", status: "APPROVED", completedUnratedAt: null } })
            expect(state.logged[0].details).toMatchObject({ taskId: "t1", costId: "k1" })
            expect(state.locks).toContain("Task t1")
        })

        it("rated since waits for its rating to be rolled back first", async () => {
            state.rows = { expense: [cost({ ratings: [{ id: "w1" }] })] }
            state.logs = [paid("CUSTODY")]
            await closedAs("l1", "RATED")
            // A share paid while the task itself isn't leaves its status, and its rating, as they are.
            state.rows = { expense: [cost({ ratings: [{ id: "w1" }], paymentStatus: "PENDING_PAYMENT" })] }
            expect(await standing("l1")).toEqual({ state: "open" })
        })

        it("rejected and paid goes back to rejected", async () => {
            state.rows = { expense: [cost({ ratingDue: false }, { payWay: "CASH", fromCustody: null })] }
            state.logs = [paid("CASH"), log("r1", "REVIEW_TASK", "t1", { newStatus: "REJECTED" })]
            expect(await rollBack("l1")).toBeNull()
            expect(state.written.at(-1)!.data.status).toBe("REJECTED")
        })

        it("before the task's own review changes the share alone", async () => {
            state.rows = { expense: [cost({ status: "IN_PROGRESS", paymentStatus: "PENDING_PAYMENT" }, { payWay: "CASH", fromCustody: null })] }
            state.logs = [paid("CASH")]
            expect(await rollBack("l1")).toBeNull()
            expect(state.written.at(-1)!.data).toEqual({ memberPaymentStatus: { e1: "PENDING_PAYMENT", e2: "PAID" } })
        })
    })
})

describe("custody", () => {
    const entry = (id: string, kind: string, amount: number, more: Row = {}) => ({
        id, companyId: "c1", userId: "e1", kind, amount: money(amount), date: new Date("2026-12-18"), createdAt: at, note: null, forTaskId: null, forClientId: null,
        recordedById: "a1", fundingSource: null, fundingReversedAt: null, company, user: person("e1"), ...more,
    })
    const correction = { companyId: "c1", kind: "CORRECTION", date: day, note: "By mistake", recordedById: "sa1", recordedByName: "Super Admin" }
    const given = (id = "n1") => log("l1", "GIVE_CASH_ADVANCE", "e1", { entryId: id })

    it("given from a cash account goes back to it", async () => {
        state.rows = {
            cashAdvanceEntry: [entry("n1", "GIVEN", 500, { fundingSource: "Main safe" })],
            cashAccountMovement: [{ id: "m1", accountId: "k1", custodyEntryId: "n1", recipientId: "e1", recipientName: "Mona Hany", reversal: null }],
            cashAccount: [{ id: "k1", companyId: "c1", name: "Main safe", balance: money(1000) }],
        }
        state.logs = [given()]
        expect(await shown("l1")).toMatchObject({ will: "GIVE_CASH_ADVANCE", amount: "500.00", name: "Mona Hany" })
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", fundingSource: "Main safe", amount: -500 }])
        expect(state.written).toContainEqual({ on: "cashAdvanceEntry", id: "n1", data: { fundingReversedAt: expect.any(Date) } })
        expect(added("cashAccountMovement")).toMatchObject([{ accountId: "k1", kind: "REVERSAL", amount: 500, reversesId: "m1", title: "By mistake", recipientId: "e1", recorderId: "sa1" }])
        expect(state.logged[0]).toMatchObject({ entityType: "USER", entityId: "e1", rollbackOfId: "l1", before: { balance: "500.00" }, after: { balance: "0.00" }, details: { accountId: "k1", amount: "500.00", rolledBack: "GIVE_CASH_ADVANCE" } })
        // The company, the account, then the person, as giving takes them.
        expect(state.locks.slice(0, 2)).toEqual(["Company c1", "CashAccount k1"])
        expect(state.told).toEqual([])
    })

    it("given from the giver's own goes back to theirs", async () => {
        state.rows = { cashAdvanceEntry: [entry("n1", "GIVEN", 500, { fundingSource: "Ali Hany" })], user: [person("a1")] }
        state.logs = [given()]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", fundingSource: "Ali Hany", amount: -500 }, { ...correction, userId: "a1", amount: 500 }])
        Object.assign(state, { written: [], logged: [] })
        state.rows.user = [person("a1", { status: "ARCHIVED" })]
        await closedAs("l1", "LEFT")
    })

    it("given for a task comes from what's left for it, then their running balance, and no more than they hold", async () => {
        const forTask = { forTaskId: "t1" }
        state.rows = { cashAdvanceEntry: [entry("n1", "GIVEN", 500, forTask), entry("n2", "SPENT", -200, forTask), entry("n3", "GIVEN", 200)] }
        state.logs = [given()]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry").map(e => [e.forTaskId ?? null, e.amount])).toEqual([["t1", -300], [null, -200]])
        expect(state.locks).toContain("Task t1")
        Object.assign(state, { written: [], logged: [] })
        state.rows.cashAdvanceEntry.pop()
        await closedAs("l1", "SPENT")
    })

    describe("given to someone the company owes", () => {
        const minute = (n: number) => ({ createdAt: new Date(at.getTime() + n * 60_000) })
        const owed = entry("n0", "TRANSFERRED", -3545, minute(0))

        it("is taken back while they're still below zero, whatever moved since", async () => {
            state.rows = { cashAdvanceEntry: [owed, entry("n1", "GIVEN", 882, minute(1))] }
            state.logs = [given()]
            expect(await standing("l1")).toEqual({ state: "open" })
            expect(await rollBack("l1")).toBeNull()
            expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", fundingSource: null, amount: -882 }])
            expect(state.logged[0]).toMatchObject({ before: { balance: "-2663.00" }, after: { balance: "-3545.00" } })
            for (const since of [entry("n2", "SETTLED", 2663, minute(2)), entry("n2", "TRANSFERRED", -500, minute(2))]) {
                state.written = []
                state.rows.cashAdvanceEntry = [owed, entry("n1", "GIVEN", 882, minute(1)), since]
                expect(await rollBack("l1")).toBeNull()
                expect(added("cashAdvanceEntry").map(e => e.amount)).toEqual([-882])
            }
        })

        it("and more than they were owed is taken back only while they hold the rest", async () => {
            state.rows = { cashAdvanceEntry: [entry("n0", "TRANSFERRED", -155, minute(0)), entry("n1", "GIVEN", 200, minute(1))] }
            state.logs = [given()]
            expect(await rollBack("l1")).toBeNull()
            expect(added("cashAdvanceEntry").map(e => e.amount)).toEqual([-200])
            Object.assign(state, { written: [], logged: [] })
            state.rows.cashAdvanceEntry.push(entry("n2", "SPENT", -5, minute(2)))
            await closedAs("l1", "SPENT")
        })

        it("owing them only since doesn't count", async () => {
            state.rows = { cashAdvanceEntry: [entry("n1", "GIVEN", 200, minute(1)), entry("n2", "TRANSFERRED", -300, minute(2))] }
            state.logs = [given()]
            await closedAs("l1", "SPENT")
        })

        it("two by mistake are taken back in either order", async () => {
            const first = entry("n1", "GIVEN", 100, minute(1)), second = entry("n2", "GIVEN", 100, minute(2))
            const debt = entry("n0", "TRANSFERRED", -100, minute(0))
            // The first is taken back already: the second is what paid the debt.
            state.rows = { cashAdvanceEntry: [debt, { ...first, fundingReversedAt: minute(3).createdAt }, second, entry("n3", "CORRECTION", -100, minute(3))] }
            state.logs = [given("n2")]
            expect(await rollBack("l1")).toBeNull()
            expect(added("cashAdvanceEntry").map(e => e.amount)).toEqual([-100])
            // Taken back before the second was given, it had paid nothing by then either.
            Object.assign(state, { written: [], logged: [] })
            state.rows = { cashAdvanceEntry: [entry("n0", "CORRECTION", 100, minute(0)), { ...first, fundingReversedAt: minute(1.5).createdAt }, entry("n3", "CORRECTION", -100, minute(1.5)), second, entry("n4", "RETURNED", -150, minute(3))] }
            await closedAs("l1", "SPENT")
        })
    })

    it("returned goes back to what it was for while that's open, and else to their running balance", async () => {
        const task = { id: "t1", status: "IN_PROGRESS", assignees: [{ id: "e1" }] }
        state.rows = { cashAdvanceEntry: [entry("n1", "GIVEN", 500, { forTaskId: "t1" }), entry("n2", "RETURNED", -500, { forTaskId: "t1" })], task: [task] }
        state.logs = [log("l1", "RETURN_CASH_ADVANCE", "e1", { entryId: "n2" })]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", amount: 500, forTaskId: "t1", forClientId: null }])
        state.written = []
        state.rows.task = [{ ...task, status: "COMPLETED" }]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", amount: 500, forTaskId: null, forClientId: null }])
    })

    it("corrected is corrected back, and a settled balance is below zero again", async () => {
        state.rows = { cashAdvanceEntry: [entry("n1", "CORRECTION", 50)] }
        state.logs = [log("l1", "CORRECT_CASH_ADVANCE", "e1", { entryId: "n1" })]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry").map(e => e.amount)).toEqual([-50])
        state.written = []
        state.rows = { cashAdvanceEntry: [entry("n1", "SPENT", -80), entry("n2", "SETTLED", 80)] }
        state.logs = [log("l1", "SETTLE_CASH_ADVANCE", "e1", { entryId: "n2" })]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry").map(e => e.amount)).toEqual([-80])
        // A final settlement's own isn't an act of its own.
        state.logs = [log("l1", "SETTLE_CASH_ADVANCE", "e1", { entryId: "n2", settlementId: "s1" })]
        expect(await standing("l1")).toBeUndefined()
    })

    it.each([
        ["CHANGED", { fundingReversedAt: at }], ["LEFT", { user: person("e1", { companyId: "c2" }) }], ["CUSTODY_OFF", { company: { ...company, cashAdvancesOn: false } }],
    ])("isn't undone once it's %s", async (why, more) => {
        state.rows = { cashAdvanceEntry: [entry("n1", "GIVEN", 500, more)] }
        state.logs = [given()]
        await closedAs("l1", why)
        state.logs = [given("gone")]
        await closedAs("l1", "GONE")
    })

    it("moved to the running balance by hand goes back to its task, while that's open and they hold it", async () => {
        const task = { id: "t1", status: "IN_PROGRESS", assignees: [{ id: "e1" }] }
        state.rows = { user: [person("e1")], task: [task], cashAdvanceEntry: [entry("n1", "MOVED", 300)] }
        state.logs = [log("l1", "MOVE_CASH_ADVANCE", "e1", { amount: 300, because: "BY_HAND", forTaskId: "t1" })]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAdvanceEntry")).toEqual([{ ...correction, userId: "e1", amount: -300 }, { ...correction, userId: "e1", amount: 300, forTaskId: "t1", forClientId: null }])
        Object.assign(state, { written: [], logged: [] })
        state.rows.cashAdvanceEntry = [entry("n1", "MOVED", 200)]
        await closedAs("l1", "SPENT")
        state.rows.task = [{ ...task, status: "APPROVED" }]
        await closedAs("l1", "CHANGED")
        state.logs = [log("l1", "MOVE_CASH_ADVANCE", "e1", { amount: 300, because: "TASK_APPROVED", forTaskId: "t1" })]
        expect(await standing("l1")).toBeUndefined()
    })
})

describe("a cash account", () => {
    const account = { id: "k1", companyId: "c1", name: "Main safe", company }
    const movement = (amount: number, more: Row = {}) => ({ id: "m1", accountId: "k1", title: "Bank", amount: money(amount), createdAt: at, reversal: null, account, ...more })
    const entry = (action: string) => log("l1", action, "k1", {}, { links: [{ type: "CASH_ACCOUNT_MOVEMENT", id: "m1" }] })
    beforeEach(() => { state.rows = { cashAccount: [{ id: "k1", companyId: "c1", name: "Main safe", balance: money(1000) }], cashAccountMovement: [movement(400)] } })

    it("added to has it taken off again, as an adjustment that reverses it", async () => {
        state.logs = [entry("TOP_UP_CASH_ACCOUNT")]
        expect(await shown("l1")).toMatchObject({ will: "TOP_UP_CASH_ACCOUNT", purpose: "Bank", amount: "400.00", name: "Main safe" })
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAccountMovement")).toMatchObject([{ accountId: "k1", kind: "ADJUSTMENT", amount: -400, reversesId: "m1", title: "By mistake" }])
        expect(state.logged[0]).toMatchObject({ entityType: "CASH_ACCOUNT", entityId: "k1", before: { balance: "1000.00" }, after: { balance: "600.00" } })
    })

    it("adjusted down has it put back", async () => {
        state.rows.cashAccountMovement = [movement(-400)]
        state.logs = [entry("ADJUST_CASH_ACCOUNT")]
        expect(await rollBack("l1")).toBeNull()
        expect(added("cashAccountMovement")).toMatchObject([{ kind: "REVERSAL", amount: 400, reversesId: "m1" }])
    })

    it("isn't undone twice, nor from an entry that doesn't say which movement", async () => {
        state.rows.cashAccountMovement = [movement(400, { reversal: { id: "m2" } })]
        state.logs = [entry("TOP_UP_CASH_ACCOUNT")]
        await closedAs("l1", "CHANGED")
        state.logs = [log("l1", "TOP_UP_CASH_ACCOUNT", "k1")]
        expect(await standing("l1")).toBeUndefined()
    })
})
