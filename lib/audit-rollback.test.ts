import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@prisma/client"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * Rolling back an act from its own entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66, PR 7): the Super Admin's alone, with a reason
 * and a code entered for it, the item put back as it was before it was
 * decided, or refused with why.
 */

type Row = Record<string, any>
const state = { expense: null as Row | null, clientExpense: null as Row | null, logs: [] as Row[], written: [] as Row[], logged: [] as Row[], told: [] as Row[], tries: 0, refunds: 0, limited: false, mfa: true, count: 1 }

const db: any = {
    expense: {
        findMany: async ({ where }: Row) => state.expense && where.id.in.includes(state.expense.id) ? [state.expense] : [],
        updateMany: async ({ where, data }: Row) => { state.written.push({ on: "expense", where, data }); return { count: state.count } },
    },
    clientExpense: {
        findMany: async ({ where }: Row) => state.clientExpense && where.id.in.includes(state.clientExpense.id) ? [state.clientExpense] : [],
        updateMany: async ({ where, data }: Row) => { state.written.push({ on: "clientExpense", where, data }); return { count: state.count } },
    },
    auditLog: {
        findUnique: async ({ where }: Row) => state.logs.find(l => where.id ? l.id === where.id : l.rollbackOfId === where.rollbackOfId) ?? null,
        findMany: async ({ where }: Row) => state.logs.filter(l => where.rollbackOfId ? where.rollbackOfId.in.includes(l.rollbackOfId) : where.entityId.in.includes(l.entityId) && where.action.in.includes(l.action)),
    },
    superAdmin: { findUnique: async () => ({ mfaEnabled: state.mfa, mfaSecret: state.mfa ? "sealed" : null }) },
    $queryRaw: async () => [{ companyId: "c1", archivedAt: null }],
    $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/api-utils", () => ({ RateLimiter: { getLimitData: async () => { state.tries++; return { limited: state.limited, resetAt: 1 } }, refund: async () => { state.refunds++ } } }))
vi.mock("@/lib/services/mfa.service", () => ({ MfaService: { verifyStoredCode: async (_secret: string, code: string) => code === "123456" } }))
vi.mock("@/lib/services/client-expense.service", () => ({ lockExpenseClient: async () => ({ companyId: "c1", archivedAt: null }) }))
vi.mock("@/lib/services/expense-payslip.service", () => ({ ExpensePayslipService: { lock: async () => {} } }))
vi.mock("@/lib/services/client-statement.service", () => ({ statementIssueOrder: [] }))
vi.mock("@/lib/services/filter-zone", () => ({ filterTimeZone: async () => "Africa/Cairo" }))
vi.mock("@/lib/services/attendance-lock", () => ({ lockMonths: async () => {}, lockPunchMonthsOf: async () => [], punchMonthsOf: async () => [], settledPunches: async () => [], lockedMonths: async () => new Set() }))
vi.mock("@/lib/services/attendance-recompute", () => ({ recomputeAfter: async () => {} }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notifyMany: async (to: string[], _type: string, said: Row, item: string) => { state.told.push({ to, key: said.key, item }) } } }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, entityType: string, entityId: string, { tx, ...rest }: Row) => { state.logged.push({ action, entityType, entityId, inTx: tx === db, ...rest }) } } }))

const at = new Date("2026-12-20T10:00:00.000Z")
const superAdmin = { user: { id: "sa1", role: "SUPER_ADMIN" } }
const mona = { firstName: "Mona", lastName: "Hany", firstNameAr: null, lastNameAr: null }
const expense = (more: Row = {}) => ({
    id: "x1", companyId: "c1", userId: "e1", addedById: "a1", status: "APPROVED", amount: new Prisma.Decimal(150), spentOn: new Date("2026-12-18"), purpose: "Taxi",
    rejectionReason: null, payWay: null, finalSettlementId: null, updatedAt: at, user: mona, ...more,
})
const clientExpense = (more: Row = {}) => ({
    id: "k1", companyId: "c1", clientId: "v1", amount: new Prisma.Decimal(100), fee: new Prisma.Decimal(20), spentOn: new Date("2026-12-18"), purpose: "Stamp",
    approvedAt: at, issuedAt: null, issuedStatementId: null, updatedAt: at, client: { name: "Delta", nameAr: "دلتا" }, ...more,
})
const log = (id: string, action: string, entityId: string, more: Row = {}) => ({ id, action, entityId, createdAt: at, ...more })
const right = { reason: " Wrong amount ", code: "123456", seenAt: at.toISOString() }

beforeEach(() => {
    Object.assign(state, { expense: expense(), clientExpense: clientExpense(), logs: [log("l1", "APPROVE_EXPENSE", "x1"), log("l2", "APPROVE_CLIENT_EXPENSE", "k1")], written: [], logged: [], told: [], tries: 0, refunds: 0, limited: false, mfa: true, count: 1 })
})
const service = async () => (await import("./services/rollback.service")).RollbackService
const refusal = async (id: string, input: Row = right, who: any = superAdmin) => {
    try { await (await service()).rollBack(who, id, input as any) } catch (e) { return (e as Error).message }
    return null
}
const standing = async (id: string) => (await service()).statesOf(state.logs as any).then(all => all.get(id))

describe("an entry in the audit log", () => {
    it("can be rolled back while its item is as the act left it", async () => {
        expect(await standing("l1")).toEqual({ state: "open" })
        expect(await standing("l2")).toEqual({ state: "open" })
        state.logs.push(log("l3", "UPDATE_TASK", "t1"))
        expect(await standing("l3")).toBeUndefined()
    })

    it.each([
        ["PAID", { status: "PAID", payWay: "CASH" }], ["PAYSLIP", { payWay: "PAYSLIP" }], ["SETTLEMENT", { payWay: "SETTLEMENT", finalSettlementId: "s1" }], ["CHANGED", { status: "WAITING" }],
    ])("can't once an approved expense moved on: %s", async (why, more) => {
        state.expense = expense(more)
        expect(await standing("l1")).toEqual({ state: "closed", why })
        expect(await refusal("l1")).toBe(`ROLLBACK_${why}`)
        expect(state.written).toEqual([])
    })

    it("can't once a client expense is on an issued statement, or its item is gone", async () => {
        state.clientExpense = clientExpense({ issuedAt: at, issuedStatementId: "i1" })
        expect(await standing("l2")).toEqual({ state: "closed", why: "ISSUED" })
        state.clientExpense = null
        expect(await standing("l2")).toEqual({ state: "closed", why: "GONE" })
    })

    it("can't where a later decision stands, and says when one was rolled back and by whom", async () => {
        state.logs.push(log("r1", "ROLL_BACK", "x1", { rollbackOfId: "l1", superAdmin: { firstName: "Super", lastName: "Admin" } }), log("l4", "APPROVE_EXPENSE", "x1"))
        expect(await standing("l1")).toEqual({ state: "done", at: at.toISOString(), by: "Super Admin" })
        expect(await standing("l4")).toEqual({ state: "open" })
        expect(await refusal("l1")).toBe("ROLLBACK_ALREADY")
        state.logs = state.logs.filter(l => l.id !== "r1")
        expect(await standing("l1")).toEqual({ state: "closed", why: "CHANGED" })
    })

    it("has each reason in both languages", () => {
        for (const why of ["GONE", "PAID", "PAYSLIP", "SETTLEMENT", "ISSUED", "CHANGED"]) for (const words of [en, ar]) expect(words[`rollback_closed_${why}` as keyof typeof en]).toBeTruthy()
        for (const act of ["APPROVE_EXPENSE", "REJECT_EXPENSE", "APPROVE_CLIENT_EXPENSE"]) for (const words of [en, ar]) expect(words[`rollback_will_${act}` as keyof typeof en]).toBeTruthy()
    })
})

describe("rolling back", () => {
    it("puts an approved expense back to waiting, with an entry linked to the one it undid, and tells whose it is", async () => {
        expect(await refusal("l1")).toBeNull()
        expect(state.written).toEqual([{
            on: "expense", where: { id: "x1", status: "APPROVED", updatedAt: at },
            data: { status: "WAITING", decidedAt: null, decidedById: null, rejectionReason: null, automaticPaymentFailure: null },
        }])
        expect(state.logged).toEqual([{
            action: "ROLL_BACK", entityType: "EXPENSE", entityId: "x1", inTx: true, superAdminId: "sa1", rollbackOfId: "l1", before: { status: "APPROVED" }, after: { status: "WAITING" },
            details: { companyId: "c1", forUserId: "e1", amount: "150.00", rolledBack: "APPROVE_EXPENSE", reason: "Wrong amount" },
        }])
        expect(state.told).toEqual([{ to: ["e1"], key: "notice_expense_rolled_back", item: "x1" }])
    })

    it("puts a rejected one back too, keeping why it was rejected, and tells whoever added it", async () => {
        state.expense = expense({ status: "REJECTED", rejectionReason: "No receipt" })
        state.logs = [log("l1", "REJECT_EXPENSE", "x1")]
        expect(await refusal("l1")).toBeNull()
        expect(state.logged[0]).toMatchObject({ before: { status: "REJECTED", rejectionReason: "No receipt" }, after: { status: "WAITING", rejectionReason: null } })
        expect(state.told[0].to).toEqual(["e1", "a1"])
    })

    it("puts a client expense's approval back, and tells nobody", async () => {
        expect(await refusal("l2")).toBeNull()
        expect(state.written).toEqual([{ on: "clientExpense", where: { id: "k1", approvedAt: at, issuedAt: null, updatedAt: at }, data: { approvedAt: null } }])
        expect(state.logged[0]).toMatchObject({ action: "ROLL_BACK", entityType: "CLIENT_EXPENSE", rollbackOfId: "l2", details: { clientId: "v1", amount: "100.00", fee: "20.00", rolledBack: "APPROVE_CLIENT_EXPENSE" } })
        expect(state.told).toEqual([])
    })

    it("is the Super Admin's alone", async () => {
        expect(await refusal("l1", right, { user: { id: "a1", role: "ADMIN" } })).toBe("FORBIDDEN")
        await expect((await service()).preview({ user: { id: "a1", role: "ADMIN" } }, "l1")).rejects.toThrow("FORBIDDEN")
    })

    it("needs a reason, asked before the code's tried", async () => {
        for (const reason of [undefined, "  ", "x".repeat(301)]) expect(await refusal("l1", { ...right, reason })).toBe("ROLLBACK_REASON_NEEDED")
        expect(state.tries).toBe(0)
    })

    it("needs a code entered for it, whatever was confirmed before", async () => {
        const confirmed = { user: { ...superAdmin.user, mfaEnabled: true, stepUpAt: Date.now() } }
        expect(await refusal("l1", { ...right, code: undefined }, confirmed)).toBe("ROLLBACK_CODE_WRONG")
        expect(state.tries).toBe(0)
        expect(await refusal("l1", { ...right, code: "654321" }, confirmed)).toBe("ROLLBACK_CODE_WRONG")
        expect([state.tries, state.refunds]).toEqual([1, 0])
        state.limited = true
        expect(await refusal("l1")).toBe("ROLLBACK_CODE_TRIES")
        state.limited = false
        state.mfa = false
        expect(await refusal("l1")).toBe("MFA_ENROL_REQUIRED")
        expect(state.written).toEqual([])
    })

    it("is refused where the item changed since the dialog showed it, or as it was written", async () => {
        expect(await refusal("l1", { ...right, seenAt: "2026-12-19T10:00:00.000Z" })).toBe("ROLLBACK_CHANGED")
        expect(state.written).toEqual([])
        state.count = 0
        expect(await refusal("l1")).toBe("ROLLBACK_CHANGED")
        expect(state.logged).toEqual([])
    })

    it("isn't offered on any other act, nor on an entry that's gone", async () => {
        state.logs.push(log("l3", "DELETE_EXPENSE", "x1"))
        expect(await refusal("l3")).toBe("ROLLBACK_NOT_OFFERED")
        expect(await refusal("none")).toBe("ROLLBACK_ENTRY_NOT_FOUND")
    })

    it("says what it's about, as the dialog opens", async () => {
        expect(await (await service()).preview(superAdmin, "l2")).toEqual({ seenAt: at.toISOString(), will: "APPROVE_CLIENT_EXPENSE", purpose: "Stamp", amount: "120.00", date: "2026-12-18", name: "Delta", nameAr: "دلتا" })
    })
})
