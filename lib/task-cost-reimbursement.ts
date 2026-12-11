import { asRecord, dueParts } from "@/lib/costs-total"

import { leftPayroll } from "@/lib/expense-payslip"

type Money = number | string | { toString(): string }

type Cost = {
    id: string
    authorId: string | null
    description: string | null
    amount: Money
    fromAdvance: Money
    reimbursement: { id?: string; paidAt?: Date | null; userId: string; amount: Money; status: string; payWay: string | null; payslipYear: number | null; payslipMonth: number | null } | null
}

type PayableTask = {
    id: string
    totalCost: Money
    memberCosts: unknown
    memberPaymentStatus: unknown
    companyId: string | null
    assignees: { id: string; companyId: string | null; status?: string; ownerPeriods?: { id: string; startsAt: Date; endsAt: Date | null }[] }[]
    costs: Cost[]
}

type Common = { taskId: string; userId: string | null; amount: number }

export type TaskCostForPayment =
    | (Common & { kind: "cost"; costId: string; userId: string; description: string | null; reopenedReceiptId?: string })
    | (Common & { kind: "legacy"; reason: "NO_RECIPIENT" | "UNRECONCILED" })

export function taskCostsForPayment(task: PayableTask, employeeId?: string | null): TaskCostForPayment[] {
    const assignees = new Map(task.assignees.filter(assignee => assignee.companyId === task.companyId).map(assignee => [assignee.id, assignee]))
    const shares = asRecord(task.memberCosts)
    const costsByAuthor = new Map<string, Cost[]>()
    for (const cost of task.costs) {
        if (!cost.authorId || !Object.hasOwn(shares, cost.authorId)) continue
        const costs = costsByAuthor.get(cost.authorId) ?? []
        costs.push(cost)
        costsByAuthor.set(cost.authorId, costs)
    }

    return dueParts([{ ...task, totalCost: Number(task.totalCost) }], employeeId).flatMap<TaskCostForPayment>(part => {
        const { userId } = part
        if (!task.companyId || !userId || !assignees.has(userId)) {
            return [{ ...part, kind: "legacy", reason: "NO_RECIPIENT" }]
        }

        const costs = (costsByAuthor.get(userId) ?? []).map(cost => ({
            ...cost,
            net: piastres(cost.amount) - piastres(cost.fromAdvance),
        }))
        const amount = costs.reduce((sum, cost) => sum + cost.net, 0)
        const isInvalid = costs.some(cost => {
            if (!Number.isSafeInteger(cost.net) || cost.net < 0 || piastres(cost.fromAdvance) < 0) return true
            const payment = cost.reimbursement
            if (!payment) return false
            // Paid, queued for a payslip, or reserved for a final settlement (Codex on PR 524).
            const recorded = payment.status === "PAID" ||
                (payment.status === "APPROVED" && payment.payWay === "PAYSLIP" && payment.payslipYear !== null && payment.payslipMonth !== null) ||
                (payment.status === "APPROVED" && payment.payWay === "SETTLEMENT")
            return !recorded || payment.userId !== userId || piastres(payment.amount) !== cost.net || cost.net === 0
        })
        if (isInvalid || amount !== piastres(part.amount)) {
            return [{ ...part, kind: "legacy", reason: "UNRECONCILED" }]
        }
        const recipient = assignees.get(userId)
        return costs.flatMap(cost => {
            if (cost.net <= 0) return []
            const payment = cost.reimbursement
            const reopenedReceiptId = payment?.status === "APPROVED" && payment.id && recipient?.status &&
                leftPayroll({ status: recipient.status, ownerPeriods: recipient.ownerPeriods ?? [] }, { ...payment, paidAt: payment.paidAt ?? null })
                ? payment.id : undefined
            if (payment && !reopenedReceiptId) return []
            return [{
                taskId: task.id,
                costId: cost.id,
                kind: "cost",
                userId,
                description: cost.description,
                amount: cost.net / 100,
                ...(reopenedReceiptId && { reopenedReceiptId }),
            }]
        })
    })
}

const piastres = (amount: Money) => Math.round(Number(amount) * 100)
