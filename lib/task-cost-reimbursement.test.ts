import { describe, expect, it } from "vitest"
import { taskCostsForPayment } from "./task-cost-reimbursement"

type Task = Parameters<typeof taskCostsForPayment>[0]
type Cost = Task["costs"][number]

function cost(id: string, amount: number, overrides: Partial<Cost> = {}): Cost {
    return { id, authorId: "employee", description: null, amount, fromAdvance: 0, reimbursement: null, ...overrides }
}

function task(costs: Cost[], overrides: Partial<Task> = {}): Task {
    return {
        id: "task",
        totalCost: 50,
        memberCosts: { employee: 50 },
        memberPaymentStatus: {},
        companyId: "company",
        assignees: [{ id: "employee", companyId: "company" }],
        costs,
        ...overrides,
    }
}

describe("Employee Costs reimbursement details", () => {
    it("lists each entry separately and excludes what its advance covered", () => {
        const rows = taskCostsForPayment(task([
            cost("travel", 35, { fromAdvance: 5, description: "Travel" }),
            cost("parking", 20),
            cost("tolls", 15, { fromAdvance: 15 }),
        ]))
        expect(rows).toMatchObject([
            { kind: "cost", costId: "travel", userId: "employee", amount: 30, description: "Travel" },
            { kind: "cost", costId: "parking", userId: "employee", amount: 20 },
        ])
    })

    it("excludes costs already paid or queued for a payslip without excluding the rest of their share", () => {
        const paid = { userId: "employee", amount: 10, status: "PAID", payWay: "CASH", payslipYear: null, payslipMonth: null }
        const queued = { userId: "employee", amount: 15, status: "APPROVED", payWay: "PAYSLIP", payslipYear: 2026, payslipMonth: 12 }
        expect(taskCostsForPayment(task([
            cost("paid", 10, { reimbursement: paid }),
            cost("queued", 15, { reimbursement: queued }),
            cost("open", 25),
        ]))).toMatchObject([{ kind: "cost", costId: "open", amount: 25 }])
    })

    it("keeps a cost reserved for a final settlement out, and the rest of the share payable (Codex on PR 524)", () => {
        const reserved = { userId: "employee", amount: 15, status: "APPROVED", payWay: "SETTLEMENT", payslipYear: null, payslipMonth: null }
        expect(taskCostsForPayment(task([
            cost("reserved", 15, { reimbursement: reserved }),
            cost("open", 35),
        ]))).toMatchObject([{ kind: "cost", costId: "open", amount: 35 }])
    })

    it("keeps a recorded legacy share out of individual payment", () => {
        const t = task([cost("travel", 50)], { memberPaymentStatus: { employee: "PAID" } })
        expect(taskCostsForPayment(t)).toEqual([])
    })

    it("keeps legacy and incomplete balances visible without targeting an unverifiable recipient", () => {
        const costs = [cost("travel", 25)]
        expect(taskCostsForPayment(task(costs, { totalCost: 70 }))).toMatchObject([
            { kind: "legacy", reason: "UNRECONCILED", amount: 50, userId: "employee" },
            { kind: "legacy", reason: "NO_RECIPIENT", amount: 20, userId: null },
        ])
        expect(taskCostsForPayment(task(costs, { assignees: [{ id: "employee", companyId: "other" }] }))).toMatchObject([
            { kind: "legacy", reason: "NO_RECIPIENT" },
        ])
        expect(taskCostsForPayment(task(costs), "other")).toEqual([])
    })

    it("blocks the share when a recorded payment no longer matches its entry", () => {
        const reimbursement = { userId: "employee", amount: 5, status: "PAID", payWay: "CASH", payslipYear: null, payslipMonth: null }
        expect(taskCostsForPayment(task([
            cost("travel", 25, { reimbursement }),
            cost("parking", 25),
        ]))).toMatchObject([{ kind: "legacy", reason: "UNRECONCILED" }])
    })
})
