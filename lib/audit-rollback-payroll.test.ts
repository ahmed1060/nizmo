import { beforeEach, describe, expect, it, vi } from "vitest"
import { Prisma } from "@prisma/client"
import { ROLLBACK_BACK } from "./rollback"
import { noticeDate, renderNotice } from "./notice"
import { englishNotice } from "./notice-row"
import { installmentLabel } from "./salary-advance-repay"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Rolling back a month's payroll (LATER_CHANGES_PLAN.md §7.85): marked paid,
 * it's approved again; approved, a draft again with what its approval did put
 * back. What's the same for every act is audit-rollback.test.ts's.
 */

type Row = Record<string, any>
const at = (iso: string) => new Date(iso)
const approvedAt = at("2026-12-31T10:00:00.000Z"), paidAt = at("2027-01-01T09:00:00.000Z"), touched = at("2027-01-01T09:30:00.000Z")
const state = { logs: [] as Row[], rows: {} as Record<string, Row[]>, written: [] as Row[], logged: [] as Row[], told: [] as Row[], recomputed: [] as unknown[], gone: false, settledIn: false, locks: [] as string[], meanwhile: {} as Record<string, () => void> }

const OPS = ["in", "not", "gt", "gte", "lt", "lte"]
const same = (a: any, b: any) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b)
const holds = (value: any, want: any): boolean => {
    if (!want || typeof want !== "object" || want instanceof Date) return same(value ?? null, want)
    // A relation's own filter: the rows here are only those it would find.
    if (!Object.keys(want).some(k => OPS.includes(k))) return true
    return Object.entries(want as Row).every(([op, x]) => op === "in" ? x.includes(value) : op === "not" ? !same(value ?? null, x)
        : value != null && (op === "gt" ? value > x : op === "gte" ? value >= x : op === "lt" ? value < x : value <= x))
}
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, want]) => want === undefined || holds(row[k], want))
const table = (name: string) => {
    const found = (where?: Row) => (state.rows[name] ?? []).filter(row => matches(row, where))
    const write = (does: string, where: Row, data?: Row) => {
        const ids = found(where).map(r => r.id)
        state.written.push({ on: name, does, ids, ...(data && { data }) })
        return { count: ids.length }
    }
    return {
        findMany: async ({ where }: Row = {}) => found(where), findUnique: async ({ where }: Row) => found(where)[0] ?? null,
        count: async ({ where }: Row = {}) => found(where).length,
        update: async ({ where, data }: Row) => { write("update", where, data) }, updateMany: async ({ where, data }: Row) => write("update", where, data),
        deleteMany: async ({ where }: Row) => write("delete", where),
    }
}
const db: any = {
    ...Object.fromEntries(["payrollRun", "payslip", "debt", "salaryAdvance", "expense", "finalSettlement", "attendanceDay", "attendancePayrollEntry", "attendanceDiscrepancy", "overtimeApproval", "user", "superAdmin", "task", "company"].map(n => [n, table(n)])),
    auditLog: {
        findUnique: async ({ where }: Row) => state.logs.find(l => where.id ? l.id === where.id : l.rollbackOfId === where.rollbackOfId) ?? null,
        findMany: async ({ where }: Row) => state.logs.filter(l => matches(l, where)).sort((a, b) => a.createdAt - b.createdAt),
        findFirst: async () => null,
    },
    // `meanwhile`: what whoever held a row saved before it was let go of.
    $queryRaw: async (sql: TemplateStringsArray) => {
        const on = /FROM "(\w+)"/.exec(sql.join("?"))?.[1] ?? "advisory"
        state.locks.push(on)
        state.meanwhile[on]?.()
        return []
    },
    $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/fresh-code", () => ({ assertFreshCode: async () => {} }))
vi.mock("@/lib/services/attendance-lock", () => ({
    lockMonths: async (_tx: unknown, _company: string, months: string[]) => { state.locks.push(`months ${months.join(" ")}`) },
    lockPunchMonthsOf: async () => [], punchMonthsOf: async () => [], settledPunches: async () => [], lockedMonths: async () => new Set(),
}))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async (...args: unknown[]) => { state.recomputed.push(args) } }))
vi.mock("@/lib/services/attendance-punch-retention.service", () => ({ AttendancePunchRetentionService: { mayBeGone: async () => state.gone } }))
vi.mock("@/lib/services/expense-payslip.service", () => ({ ExpensePayslipService: { lock: async () => { state.locks.push("expenses") } } }))
vi.mock("@/lib/services/payroll-run.service", () => ({ PayrollRunService: { settledIn: async () => state.settledIn } }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: {
    notifyMany: async (to: string[], type: string, said: Row, related: string) => { state.told.push({ to, type, said, related }) },
    notifySuperAdmins: async (to: string[], type: string, said: Row, related: string) => { state.told.push({ admins: to, type, said, related }) },
} }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...rest }: Row) => { state.logged.push({ action, entityType, entityId, inTx: tx === db, ...rest }) } } }))

const amount = (n: number) => new Prisma.Decimal(n)
const line = (source: string, sourceId: string | null, n: number, label = "") => ({ kind: "DEDUCTION", source, sourceId, amount: amount(n), adjustmentDays: null, label })
const paying = { earningsAmount: amount(1500), deductionsAmount: amount(0), carriedAmount: amount(0), daysPaid: 31 }
const run = (more: Row = {}) => ({
    id: "r12", companyId: "c1", year: 2026, month: 12, status: "APPROVED", approvedAt, approvedById: "a1", paidAt: null, paidById: null,
    periodStart: at("2026-12-01"), periodEnd: at("2026-12-31"), payday: at("2027-01-01"), paydayChanged: false, attendanceIncluded: true, updatedAt: touched,
    company: { name: "Nile", nameAr: "النيل", timezone: "Africa/Cairo", payrollCloseDay: null, payslipsVisible: true }, ...more,
})
const share = { taskId: "t1", task: { status: "APPROVED", paymentStatus: "PAID", ratingDue: false, memberPaymentStatus: { e2: "PAID" }, ratings: [] as Row[] } }
const admin = { user: { id: "sa1", role: "SUPER_ADMIN", name: "Root" } } as any
const service = async () => (await import("./services/rollback.service")).RollbackService
const standing = async (id: string) => (await service()).statesOf(state.logs as any).then(all => all.get(id))
const shown = async (id: string) => (await service()).preview(admin, id)
const rollBack = async (id: string) => {
    try { await (await service()).rollBack(admin, id, { reason: "By mistake", code: "123456", seenAt: (await shown(id)).seenAt }) } catch (e) { return (e as Error).message }
    return null
}
const closedAs = async (id: string, why: string) => {
    expect(await standing(id)).toEqual({ state: "closed", why })
    expect(await rollBack(id)).toBe(`ROLLBACK_${why}`)
    expect([state.written, state.logged, state.told]).toEqual([[], [], []])
}
const wrote = (on: string) => state.written.filter(w => w.on === on).map(({ on: _on, ...rest }) => rest)

beforeEach(() => {
    Object.assign(state, {
        written: [], logged: [], told: [], recomputed: [], gone: false, settledIn: false, locks: [], meanwhile: {},
        logs: [{ id: "l1", action: "APPROVE_PAYROLL", entityId: "r12", details: {}, createdAt: approvedAt, rollbackOfId: null }],
        rows: {
            payrollRun: [run()],
            user: [{ id: "a1", status: "ACTIVE" }], superAdmin: [{ id: "sa1" }, { id: "sa2" }],
            payslip: [
                { id: "p1", payrollRunId: "r12", userId: "e1", excluded: false, emailedAt: null, ...paying, netAmount: amount(1000.5), lines: [line("DEBT_RECOVERY", "d1", 200), line("SALARY_ADVANCE", "s1", 100, installmentLabel(2, 4))] },
                { id: "p2", payrollRunId: "r12", userId: "e2", excluded: false, emailedAt: null, ...paying, netAmount: amount(500), lines: [line("EXPENSE", null, 75)] },
            ],
            debt: [{ id: "d1", status: "SETTLED", recoveredAmount: amount(300) }, { id: "d2", source: "PAYSLIP_CARRY", sourceId: "p1", status: "OUTSTANDING", recoveredAmount: amount(0) }],
            company: [{ id: "c1", salaryAdvanceOneOpen: true }],
            salaryAdvance: [{ id: "s1", companyId: "c1", userId: "e1", repaidAt: null, status: "APPROVED", months: 4, installmentsPaid: 2, settleBy: null, atEnd: null, movedYear: null, movedMonth: null }],
            expense: [{ id: "x1", companyId: "c1", userId: "e2", payWay: "PAYSLIP", status: "PAID", payslipYear: 2026, payslipMonth: 12, amount: amount(75), taskCost: share }],
            task: [{ id: "t1", ...share.task }],
            finalSettlement: [{ id: "f1", companyId: "c1", payrollRunId: "r12", status: "APPROVED", createdAt: at("2026-12-20T10:00:00.000Z"), paidAmount: amount(0), lastWorkingDay: at("2026-12-15T12:00:00.000Z") }],
            attendanceDay: [{ id: "y1", lockedByPayrollRunId: "r12" }, { id: "y2", lockedByPayrollRunId: "r12" }, { id: "y3", lockedByPayrollRunId: "r11" }],
            attendancePayrollEntry: [{ id: "n1", payrollRunId: "r12" }],
            attendanceDiscrepancy: [{ id: "q1", payrollRunId: "r12", resolvedAt: null }],
            overtimeApproval: [
                { id: "o1", companyId: "c1", status: "REJECTED", note: "Not approved before payroll", decidedById: "a1", date: at("2026-12-10") },
                { id: "o2", companyId: "c1", status: "REJECTED", note: "Too late", decidedById: "a1", date: at("2026-12-11") },
                { id: "o3", companyId: "c1", status: "REJECTED", note: "Not approved before payroll", decidedById: "a1", date: at("2026-11-10") },
            ],
        },
    })
})
const month = () => state.rows.payrollRun[0]
const paid = () => {
    Object.assign(month(), { status: "PAID", paidAt, paidById: "a1" })
    state.rows.finalSettlement[0].status = "PAID"
    state.logs.push({ id: "l2", action: "MARK_PAYROLL_PAID", entityId: "r12", details: {}, createdAt: paidAt, rollbackOfId: null })
}

describe("an approval", () => {
    it("says what goes back with it, only what the month has", async () => {
        expect(await standing("l1")).toEqual({ state: "open" })
        expect(await shown("l1")).toEqual({
            will: "APPROVE_PAYROLL", seenAt: touched.toISOString(), month: "2026-12", name: "Nile", nameAr: "النيل", told: true, payslips: 2, amount: "1500.50",
            back: [
                { what: "PAYSLIPS", n: 2 }, { what: "INSTALLMENTS", n: 1 }, { what: "DEBTS", n: 1 }, { what: "DEBTS_LEFT", n: 1 }, { what: "EXPENSES", n: 1 },
                { what: "SETTLEMENTS", n: 1 }, { what: "DAYS", n: 2 }, { what: "OVERTIME", n: 1 },
            ],
        })
        month().company.payslipsVisible = false
        expect((await shown("l1")).back).not.toContainEqual({ what: "PAYSLIPS", n: 2 })
    })

    it("puts all it did back, in one go", async () => {
        // Loaded here, as the services are: it reads the database the mock above stands for.
        const { payslipMark } = await import("./services/payslip-notices")
        expect(await rollBack("l1")).toBeNull()
        expect(wrote("payrollRun")).toEqual([{ does: "update", ids: ["r12"], data: {
            status: "DRAFT", payslipsBefore: Object.fromEntries(state.rows.payslip.map(p => [p.userId, { id: p.id, mark: payslipMark(p as any, month() as any, () => ({ days: 0, leave: null })) }])), approvedAt: null, approvedById: null, attendanceIncluded: false, payrollDeductions: Prisma.DbNull, personDeductions: Prisma.DbNull,
            periodStart: null, periodEnd: null, payday: null,
        } }])
        expect(wrote("debt")).toEqual([
            { does: "update", ids: ["d1"], data: { recoveredAmount: { decrement: amount(200) }, status: "OUTSTANDING", settledAt: null } },
            { does: "delete", ids: ["d2"] },
        ])
        expect(wrote("salaryAdvance")).toEqual([{ does: "update", ids: ["s1"], data: { installmentsPaid: 1, repaidAt: null } }])
        // Still on this month's payslip, to be paid as it's approved again.
        expect(wrote("expense")).toEqual([{ does: "update", ids: ["x1"], data: { status: "APPROVED", paidAt: null, paidById: null } }])
        expect(wrote("task")).toMatchObject([{ ids: ["t1"], data: { memberPaymentStatus: { e2: "PENDING_PAYMENT" }, paymentStatus: "PENDING_PAYMENT" } }])
        expect(wrote("finalSettlement")).toEqual([{ does: "update", ids: ["f1"], data: { status: "PENDING", payrollRunId: null } }])
        expect(wrote("attendanceDay")).toEqual([{ does: "update", ids: ["y1", "y2"], data: { lockedByPayrollRunId: null, inputsHash: "" } }])
        expect(wrote("attendancePayrollEntry")).toEqual([{ does: "delete", ids: ["n1"] }])
        expect(wrote("attendanceDiscrepancy")).toEqual([{ does: "delete", ids: ["q1"] }])
        // Rejected by the approval itself, in its own days: what somebody rejected stays.
        expect(wrote("overtimeApproval")).toEqual([{ does: "delete", ids: ["o1"] }])
        expect(state.recomputed).toEqual([["c1", "2026-12-01"]])
        expect(state.logged).toEqual([{
            action: "ROLL_BACK", entityType: "PAYROLL", entityId: "r12", inTx: true, superAdminId: "sa1", rollbackOfId: "l1",
            before: { payrollStatus: "APPROVED" }, after: { payrollStatus: "DRAFT" },
            details: { companyId: "c1", year: 2026, month: 12, rolledBack: "APPROVE_PAYROLL", reason: "By mistake" },
        }])
        expect(state.locks).toEqual(["months 2026-12 2027-01", "SalaryAdvance", "Debt", "expenses", "PayrollRun", "Task"])
    })

    it("tells whoever approved it, and nobody whose money it was", async () => {
        await rollBack("l1")
        expect(state.told).toEqual([{ to: ["a1"], type: "PAYROLL_ROLLED_BACK", said: { key: "notice_payroll_approval_rolled_back", params: { month: { month: "2026-12" } } }, related: "/dashboard/payroll?year=2026&month=12" }])
    })

    it("tells another Super Admin who approved it, never the one rolling it back", async () => {
        month().approvedById = "sa2"
        expect((await shown("l1")).told).toBe(false)
        await rollBack("l1")
        expect(state.told).toMatchObject([{ admins: ["sa2"] }])
        state.told = []
        month().approvedById = "sa1"
        await rollBack("l1")
        expect(state.told).toEqual([])
    })

    it("keeps a payday and a close of the month's own", async () => {
        Object.assign(month(), { paydayChanged: true, periodEnd: at("2026-12-30") })
        await rollBack("l1")
        expect(wrote("payrollRun")[0].data).not.toHaveProperty("payday")
        expect(wrote("payrollRun")[0].data).not.toHaveProperty("periodEnd")
    })

    it("keeps its close where a contract that ended in it was settled by it", async () => {
        state.settledIn = true
        await rollBack("l1")
        expect(wrote("payrollRun")[0].data).not.toHaveProperty("periodEnd")
    })

    it("puts back the installments payroll settled early together", async () => {
        state.rows.payslip[0].lines = [line("SALARY_ADVANCE", "s1", 300, installmentLabel(2, 4, 4))]
        Object.assign(state.rows.salaryAdvance[0], { installmentsPaid: 4, settleBy: "PAYROLL" })
        expect((await shown("l1")).back).toContainEqual({ what: "INSTALLMENTS", n: 3 })
        await rollBack("l1")
        expect(wrote("salaryAdvance")).toEqual([{ does: "update", ids: ["s1"], data: { installmentsPaid: 1, repaidAt: null } }])
    })

    it("waits for a payment marked since to be rolled back first", async () => {
        paid()
        await closedAs("l1", "PAYROLL_PAID")
    })

    it("is closed once a later month is approved, but not an earlier one", async () => {
        state.rows.payrollRun.push(run({ id: "r11", month: 11 }))
        expect(await standing("l1")).toEqual({ state: "open" })
        state.rows.payrollRun.push(run({ id: "r1", year: 2027, month: 1 }))
        await closedAs("l1", "PAYROLL_LATER")
    })

    it("is closed once a payslip was emailed", async () => {
        state.rows.payslip[1].emailedAt = paidAt
        await closedAs("l1", "PAYROLL_SENT")
    })

    it("is closed once a final settlement made since counted it", async () => {
        state.rows.finalSettlement.push({ id: "f2", companyId: "c1", payrollRunId: null, status: "PENDING", createdAt: paidAt, paidAmount: amount(0) })
        await closedAs("l1", "PAYROLL_SETTLED")
    })

    it.each<[string, () => void]>([
        ["a debt written off", () => { state.rows.debt[0].status = "WAIVED" }],
        ["a debt without what it took", () => { state.rows.debt[0].recoveredAmount = amount(100) }],
        ["a debt it left, partly recovered", () => { state.rows.debt[1].recoveredAmount = amount(10) }],
        ["a salary advance with another installment taken", () => { state.rows.salaryAdvance[0].installmentsPaid = 3 }],
        ["a salary advance settled early", () => { state.rows.salaryAdvance[0].settleBy = "CASH" }],
        ["an installment moved past it", () => { Object.assign(state.rows.salaryAdvance[0], { movedYear: 2027, movedMonth: 2 }) }],
        ["an expense whose payment was rolled back", () => { state.rows.expense[0].status = "APPROVED" }],
    ])("is closed by %s since", async (_what, change) => {
        change()
        await closedAs("l1", "PAYROLL_MOVED")
    })

    it("is closed once a task it paid was rated, a difference was settled, or its punches are gone", async () => {
        share.task.ratings.push({ id: "g1" })
        await closedAs("l1", "RATED")
        share.task.ratings.length = 0
        state.rows.attendanceDiscrepancy[0].resolvedAt = paidAt
        await closedAs("l1", "PAYROLL_DIFFERENCE")
        state.rows.attendanceDiscrepancy[0].resolvedAt = null
        state.gone = true
        await closedAs("l1", "PAYROLL_SCANS")
    })

    it("is closed once someone whose salary advance it finished has another, where each may have one (Codex on PR 683)", async () => {
        const finished = state.rows.salaryAdvance[0]
        Object.assign(finished, { months: 2, repaidAt: approvedAt })
        state.rows.payslip[0].lines[1].label = installmentLabel(2, 2)
        expect(await standing("l1")).toEqual({ state: "open" })
        const other = { id: "s2", companyId: "c1", userId: "e1", status: "PENDING", repaidAt: null }
        state.rows.salaryAdvance.push(other)
        await closedAs("l1", "PAYROLL_ADVANCE")
        // Several each, somebody else's, or one not finished here, don't matter.
        state.rows.company[0].salaryAdvanceOneOpen = false
        expect(await standing("l1")).toEqual({ state: "open" })
        state.rows.company[0].salaryAdvanceOneOpen = true
        other.userId = "e2"
        expect(await standing("l1")).toEqual({ state: "open" })
        // Asked for as it's rolled back: held, and read again once it's let go of.
        other.userId = "e1"
        state.rows.salaryAdvance.pop()
        state.meanwhile.User = () => { state.rows.salaryAdvance.push(other) }
        expect(await rollBack("l1")).toBe("ROLLBACK_PAYROLL_ADVANCE")
        expect(state.locks).toEqual(["months 2026-12 2027-01", "User", "SalaryAdvance", "Debt", "expenses", "PayrollRun", "Task"])
        expect(state.written).toEqual([])
    })

    it("is refused where a task it paid is rated as it's rolled back (Codex on PR 683)", async () => {
        state.meanwhile.Task = () => { share.task.ratings.push({ id: "g1" }) }
        const refused = await rollBack("l1")
        share.task.ratings.length = 0
        expect(refused).toBe("ROLLBACK_RATED")
        expect(state.written).toEqual([])
    })

    it("is closed once it's a draft, or was approved again since", async () => {
        state.logs.push({ id: "l9", action: "APPROVE_PAYROLL", entityId: "r12", details: {}, createdAt: paidAt, rollbackOfId: null })
        await closedAs("l1", "CHANGED")
        state.logs.pop()
        month().status = "DRAFT"
        await closedAs("l1", "CHANGED")
        state.rows.payrollRun = []
        await closedAs("l1", "GONE")
    })
})

describe("a month marked paid", () => {
    beforeEach(() => {
        paid()
        state.rows.expense.push({ id: "x2", companyId: "c1", userId: "e3", payWay: "SETTLEMENT", status: "PAID", amount: amount(40), taskCost: null })
    })

    it("is approved again, with the settlements and expenses it paid", async () => {
        expect(await standing("l2")).toEqual({ state: "open" })
        expect(await shown("l2")).toEqual({
            will: "MARK_PAYROLL_PAID", seenAt: touched.toISOString(), month: "2026-12", name: "Nile", nameAr: "النيل", told: true, paidOn: "2027-01-01",
            back: [{ what: "SETTLEMENTS_PAID", n: 1 }, { what: "EXPENSES_PAID", n: 1 }],
        })
        expect(await rollBack("l2")).toBeNull()
        expect(state.written).toEqual([
            { on: "expense", does: "update", ids: ["x2"], data: { status: "APPROVED", paidAt: null, paidById: null } },
            { on: "finalSettlement", does: "update", ids: ["f1"], data: { status: "APPROVED" } },
            { on: "payrollRun", does: "update", ids: ["r12"], data: { status: "APPROVED", paidAt: null, paidById: null } },
        ])
        expect(state.logged).toMatchObject([{ action: "ROLL_BACK", rollbackOfId: "l2", before: { payrollStatus: "PAID" }, after: { payrollStatus: "APPROVED" }, details: { rolledBack: "MARK_PAYROLL_PAID" } }])
        expect(state.told).toMatchObject([{ to: ["a1"], said: { key: "notice_payroll_paid_rolled_back" } }])
        expect(state.recomputed).toEqual([])
    })

    it("can go back with a later month approved and its payslips sent: nothing it did touches them", async () => {
        state.rows.payrollRun.push(run({ id: "r1", year: 2027, month: 1 }))
        state.rows.payslip[0].emailedAt = paidAt
        expect(await standing("l2")).toEqual({ state: "open" })
    })

    it("is closed once a final settlement read it as paid, or its task was rated", async () => {
        state.rows.finalSettlement.push({ id: "f2", companyId: "c1", payrollRunId: null, status: "PENDING", createdAt: paidAt, paidAmount: amount(900), lastWorkingDay: at("2026-12-28T12:00:00.000Z") })
        await closedAs("l2", "PAYROLL_SETTLED")
        state.rows.finalSettlement.pop()
        state.rows.expense[1].taskCost = { ...share, task: { ...share.task, ratings: [{ id: "g1" }] } }
        await closedAs("l2", "RATED")
    })

    it("is closed once it isn't paid", async () => {
        month().status = "APPROVED"
        await closedAs("l2", "CHANGED")
    })
})

describe("the words for it", () => {
    it("name and explain each thing that goes back, in both languages", () => {
        for (const words of [en, ar] as Row[]) {
            expect(ROLLBACK_BACK.filter(what => !words[`rollback_back_${what}`] || !words[`rollback_back_${what}_text`])).toEqual([])
            for (const act of ["APPROVE_PAYROLL", "MARK_PAYROLL_PAID"]) expect(words[`rollback_with_${act}`] && words[`rollback_told_${act}`]).toBeTruthy()
        }
    })

    it("tell the month by its name, in the reader's language", () => {
        const text = { key: "notice_payroll_approval_rolled_back", params: { month: { month: "2026-12" } } } as const
        expect(renderNotice(text, k => ar[k], noticeDate("ar"))).toBe("تم التراجع عن اعتماد رواتب ديسمبر ٢٠٢٦.")
        expect(englishNotice(text)).toBe("The approval of December 2026's payroll was rolled back.")
    })
})

describe("an expense paid again with its month", () => {
    it("isn't told twice, unless it was told its payment went back", async () => {
        const { tellPaidBack } = await import("./services/expense-paid-notice")
        const tx = { notification: { findMany: async () => [
            { relatedId: "x1", userId: "e1", messageKey: "notice_expense_paid" }, { relatedId: "x2", userId: "e2", messageKey: "notice_expense_payment_rolled_back" },
        ] } } as any
        await tellPaidBack(tx, [{ id: "x1", userId: "e1" }, { id: "x2", userId: "e2" }, { id: "x3", userId: "e3" }])
        expect(state.told.map(t => t.related)).toEqual(["x2", "x3"])
    })
})
