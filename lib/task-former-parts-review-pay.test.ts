import { describe, it, expect, vi } from "vitest"

/**
 * Task transfer in place, PR 2 (Codex on PR 562): at the task's own review,
 * its costs are made payable, and paid where the company pays automatically,
 * except those of anyone taken off it whose part isn't approved yet. A task
 * sent back at review doesn't wait for their parts, so without this their
 * costs were paid with it. Their part's own review pays them.
 */

vi.mock("./services/cash-advance.service", () => ({ CashAdvanceService: {} }))
vi.mock("./services/expense-payslip.service", () => ({ ExpensePayslipService: {} }))
vi.mock("./services/expense.service", () => ({ ExpenseService: {} }))
vi.mock("./services/task-cost-payment-state", () => ({ updateReimbursedTaskShares: async () => {} }))

const money = (value: number) => ({ gt: (other: unknown) => value > Number(other), toFixed: (digits: number) => value.toFixed(digits) })
const cost = (id: string, authorId: string | null, amount = 50) =>
    ({ id, authorId, description: null, amount: money(amount), fromAdvance: 0, createdAt: new Date("2026-12-01T10:00:00Z"), payableAt: null, reimbursement: null })

async function payable(formerParts: unknown, part?: { authorId: string }) {
    const made: string[][] = []
    const tx: any = {
        task: {
            findUnique: async () => ({
                id: "t", companyId: "c1", title: "Fix the pump", totalCost: "200", memberCosts: {}, memberPaymentStatus: {}, formerParts,
                company: { timezone: "Africa/Cairo" },
                assignees: [{ id: "stays", companyId: "c1", status: "ACTIVE", ownerPeriods: [] }],
                formerAssignees: [
                    { id: "waits", companyId: "c1", status: "ACTIVE", ownerPeriods: [] },
                    { id: "approved", companyId: "c1", status: "ACTIVE", ownerPeriods: [] },
                    { id: "before", companyId: "c1", status: "ACTIVE", ownerPeriods: [] },
                ],
                costs: [cost("c-stays", "stays"), cost("c-waits", "waits"), cost("c-approved", "approved"), cost("c-before", "before"), cost("c-nobody", null)],
            }),
        },
        taskCost: { updateMany: async ({ where }: any) => { made.push(where.id.in) } },
    }
    const { autoReimburseNewTaskCosts } = await import("./services/task-cost-automatic-payment")
    await autoReimburseNewTaskCosts(tx, "t", null, { id: "a1", name: "Admin", role: "ADMIN" } as any, part)
    return made.flat().sort()
}

describe("the task's review, paying its costs", () => {
    const parts = { waits: { status: "SUBMITTED" }, approved: { status: "APPROVED" } }

    it("leaves out the costs of someone taken off it whose part isn't approved", async () => {
        expect(await payable(parts)).toEqual(["c-approved", "c-before", "c-nobody", "c-stays"])
    })

    it("holds them back whatever their part waits on: open, handed in or sent back", async () => {
        for (const status of ["OPEN", "SUBMITTED", "REJECTED"]) {
            expect(await payable({ waits: { status } })).not.toContain("c-waits")
        }
    })

    it("pays someone taken off before parts were kept with the task, as then", async () => {
        expect(await payable(null)).toEqual(["c-approved", "c-before", "c-nobody", "c-stays", "c-waits"])
    })

    it("at a part's own review, pays only that person's costs", async () => {
        expect(await payable(parts, { authorId: "waits" })).toEqual(["c-waits"])
    })
})
