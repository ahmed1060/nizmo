import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Reversing a transfer from a cash account to someone below zero
 * (LATER_CHANGES_PLAN.md §7.51): what the company owed them then comes back,
 * whether or not the audit log still has it, but not once they've left.
 * Against a real Postgres, in cash-accounts.db.test.ts.
 */

const state = vi.hoisted(() => ({
    status: "ACTIVE",
    audited: true,
    entries: [] as { id: string; amount: number; createdAt: Date }[],
    credit: { id: "given", companyId: "one", userId: "p", kind: "GIVEN", forTaskId: null, forClientId: null, amount: 100, createdAt: new Date("2026-09-01T10:00:00Z") },
}))

const tx = vi.hoisted(() => ({
    $queryRaw: async () => [],
    company: { findUnique: async () => ({ cashAdvancesAllowed: true, cashAdvancesOn: true, timezone: "Africa/Cairo" }) },
    systemSettings: { findUnique: async () => null },
    cashAccountMovement: {
        findFirst: async () => ({ id: "m", custodyEntryId: "given", amount: -100, recipientId: "p", recipientName: "P" }),
        findUnique: async () => null,
    },
    auditLog: { findFirst: async () => state.audited ? { details: { runningBefore: -200, balance: -100, amount: 100 } } : null },
    cashAdvanceEntry: {
        findFirst: async () => state.credit,
        findUnique: async () => ({ ...state.credit, user: { companyId: "one", status: state.status } }),
        findMany: async () => state.entries.filter(e => e.id !== "given"),
        aggregate: async () => ({ _sum: { amount: state.entries.reduce((sum, e) => sum + e.amount, 0) } }),
        create: async ({ data }: { data: { amount: number } }) => { state.entries.push({ id: "correction", amount: data.amount, createdAt: new Date() }) },
        update: async () => ({}),
    },
}))

vi.mock("@/lib/prisma", () => ({ prisma: { ...tx, $transaction: async (run: (db: typeof tx) => unknown) => run(tx) } }))
vi.mock("@/lib/permissions/can", () => ({ can: () => true, canCompanyWide: () => true, grantFor: () => null }))
vi.mock("@/lib/step-up", () => ({ assertStepUp: async () => undefined }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async () => undefined } }))
vi.mock("@/lib/services/cash-account.service", () => ({
    CashAccountService: {}, lockCashRequest: async () => undefined,
    lockCashAccount: async () => ({ id: "a", name: "Visa", balance: 0 }), postCashMovement: async () => ({ balance: 100 }),
}))

const reverse = async () => {
    const { CashAdvanceService } = await import("./services/cash-advance.service")
    await CashAdvanceService.reverseAccountFunding({ user: { id: "u", name: "U", role: "ADMIN" } } as never, "one", "a", "m", "Entered in error")
    return state.entries.reduce((sum, e) => sum + e.amount, 0)
}

describe("reversing custody given to someone below zero", () => {
    beforeEach(() => {
        state.status = "ACTIVE"
        state.audited = true
        state.entries = [
            { id: "spent", amount: -200, createdAt: new Date("2026-08-30T10:00:00Z") },
            { id: "given", amount: 100, createdAt: state.credit.createdAt },
        ]
    })

    it("has the company owe them what it did before", async () => {
        expect(await reverse()).toBe(-200)
    })

    it("does so once the audit entry is cleared too", async () => {
        state.audited = false
        expect(await reverse()).toBe(-200)
    })

    // Codex on PR 654: their final settlement paid what was left, so nothing is owed again.
    it("is refused once they've left with it settled", async () => {
        state.status = "ARCHIVED"
        state.entries.push({ id: "settled", amount: 100, createdAt: new Date("2026-10-01T10:00:00Z") })
        await expect(reverse()).rejects.toThrow("CASH_ACCOUNT_REVERSAL_SPENT")
        expect(state.entries).toHaveLength(3)
    })
})
