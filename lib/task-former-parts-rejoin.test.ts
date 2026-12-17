import { describe, it, expect, vi } from "vitest"
import { rejoinedOf } from "./former-parts"
import { taskCostsForPayment } from "./task-cost-reimbursement"

/**
 * Task transfer in place, PR 2 (the owner's decision, on Codex on PR 562):
 * someone taken off a task, their part approved and paid, can be put back on
 * it. What they were paid for their part is never paid again: their part is
 * paid cost by cost, so each cost paid carries its payment, and only what
 * they spend from then on is left to pay with the work.
 */

const shares = vi.hoisted(() => ({ calls: [] as any[] }))
vi.mock("./services/task-cost-payment-state", () => ({
    updateReimbursedTaskShares: async (_tx: unknown, receipts: unknown, payer: unknown) => { shares.calls.push({ receipts, payer }) },
}))

const at = new Date("2026-12-01T10:00:00Z")
type Receipt = { id: string; paidAt: Date | null; userId: string; amount: string; status: string; payWay: string | null; payslipYear: number | null; payslipMonth: number | null }
const paidReceipt = (amount: string, userId = "back"): Receipt =>
    ({ id: `e-${amount}`, paidAt: at, userId, amount, status: "PAID", payWay: "CASH", payslipYear: null, payslipMonth: null })
const cost = (id: string, amount: string, reimbursement: Receipt | null = null, authorId = "back") =>
    ({ id, authorId, description: `cost ${id}`, amount, fromAdvance: "0", createdAt: at, reimbursement })

function taskWith(costs: ReturnType<typeof cost>[], share: number, status = "PENDING_PAYMENT") {
    return {
        id: "t", companyId: "c1", title: "Fix the pump", totalCost: String(share), memberCosts: { back: share }, memberPaymentStatus: { back: status },
        company: { timezone: "Africa/Cairo" },
        formerAssignees: [{ id: "back", companyId: "c1", status: "ACTIVE", ownerPeriods: [] }],
        costs,
    }
}

async function payPart(task: ReturnType<typeof taskWith>, payer = { id: "a1", name: "Admin", role: "ADMIN" }) {
    shares.calls = []
    const expenses: any[] = []
    const audits: any[] = []
    const tx: any = {
        task: { findUnique: async () => task },
        expense: { create: async ({ data }: any) => { expenses.push(data); return { id: `new-${expenses.length}` } } },
        auditLog: { create: async ({ data }: any) => { audits.push(data) } },
    }
    const { payPartCosts } = await import("./services/task-part-payment")
    await payPartCosts(tx, "t", "back", payer as any)
    return { expenses, audits }
}

describe("someone put back on a task after their part was approved", () => {
    it("is found with when they came back, only while on it and only for an approved part", () => {
        const parts = {
            back: { status: "APPROVED", rejoinedAt: "2026-12-05T09:00:00.000Z" },
            gone: { status: "APPROVED", rejoinedAt: "2026-12-05T09:00:00.000Z" },
            open: { status: "OPEN", rejoinedAt: "2026-12-05T09:00:00.000Z" },
            never: { status: "APPROVED" },
            broken: { status: "APPROVED", rejoinedAt: "not a date" },
        }
        expect(rejoinedOf(parts, ["back", "open", "never", "broken", "stays"])).toEqual([{ person: "back", at: new Date("2026-12-05T09:00:00.000Z") }])
        expect(rejoinedOf(null, ["back"])).toEqual([])
        // Never a name read from the object's own.
        expect(rejoinedOf({}, ["constructor", "__proto__"])).toEqual([])
    })

    it("has only what they spent since left to pay, never what their part was paid", () => {
        // Paid 100 for their part; back on it, they spent 50 more.
        const task = { ...taskWith([cost("old", "100", paidReceipt("100")), cost("new", "50")], 150), assignees: [{ id: "back", companyId: "c1", status: "ACTIVE", ownerPeriods: [] }] }
        const rows = taskCostsForPayment(task)
        expect(rows).toEqual([expect.objectContaining({ kind: "cost", costId: "new", userId: "back", amount: 50 })])
    })
})

describe("paying a part before the task's review", () => {
    it("pays each cost in cash, records it as paid, and marks the share from those payments", async () => {
        const { expenses, audits } = await payPart(taskWith([cost("one", "60"), cost("two", "40")], 100))
        expect(expenses.map(e => [e.taskCostId, e.amount, e.status, e.payWay, e.userId])).toEqual([
            ["one", "60.00", "PAID", "CASH", "back"],
            ["two", "40.00", "PAID", "CASH", "back"],
        ])
        expect(expenses[0]).toMatchObject({ companyId: "c1", addedById: "a1", decidedById: "a1", paidById: "a1", purpose: "cost one", spentOn: new Date("2026-12-01T00:00:00Z") })
        expect(audits.map(a => [a.action, a.userId, a.superAdminId, a.details.costId])).toEqual([["PAY_EXPENSE", "a1", null, "one"], ["PAY_EXPENSE", "a1", null, "two"]])
        expect(shares.calls).toEqual([{ receipts: [{ taskId: "t", userId: "back" }], payer: expect.objectContaining({ id: "a1" }) }])
    })

    it("taken off again, pays only what they spent since, never what was paid", async () => {
        const { expenses } = await payPart(taskWith([cost("old", "100", paidReceipt("100")), cost("new", "50")], 150))
        expect(expenses.map(e => [e.taskCostId, e.amount])).toEqual([["new", "50.00"]])
    })

    it("with nothing left to pay, pays nothing and marks the share from what was paid", async () => {
        const { expenses } = await payPart(taskWith([cost("old", "100", paidReceipt("100"))], 100))
        expect(expenses).toEqual([])
        expect(shares.calls).toHaveLength(1)
    })

    it("pays nothing when their costs don't match their share, or a payment doesn't match its cost", async () => {
        await expect(payPart(taskWith([cost("one", "60")], 100))).rejects.toThrow("PART_COSTS_UNRECONCILED")
        await expect(payPart(taskWith([cost("old", "100", paidReceipt("90")), cost("new", "50")], 150))).rejects.toThrow("PART_COSTS_UNRECONCILED")
        expect(shares.calls).toEqual([])
    })

    it("records a Super Admin's payment under them, not as a company user", async () => {
        const { expenses, audits } = await payPart(taskWith([cost("one", "100")], 100), { id: "sa", name: "Owner", role: "SUPER_ADMIN" })
        expect(expenses[0]).toMatchObject({ addedById: null, decidedById: null, paidById: null })
        expect(audits[0]).toMatchObject({ userId: null, superAdminId: "sa" })
    })
})
