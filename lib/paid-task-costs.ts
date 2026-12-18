import { asRecord } from "@/lib/costs-total"
import { unallocatedCost } from "@/lib/cost-shares"

type Money = number | string | { toString(): string }

/**
 * How a paid cost was paid back, as its reimbursement says: paid, or added to
 * a payslip or a final settlement that pays it later. None for one marked paid
 * with its share, before costs were paid one by one.
 */
export type PaidHow = {
    status: "PAID" | "APPROVED"
    payWay: "CUSTODY" | "CASH" | "PAYSLIP" | "SETTLEMENT" | null
    fromCustody: string | null
    paidAt: Date | null
    payslip: { year: number; month: number } | null
}

type Cost = {
    id: string
    authorId: string | null
    description: string | null
    amount: Money
    fromAdvance: Money
    reimbursement: {
        userId: string
        status: string
        payWay: string | null
        fromCustody?: Money | null
        paidAt?: Date | null
        payslipYear: number | null
        payslipMonth: number | null
    } | null
}

type PaidTask = {
    id: string
    totalCost: Money
    paymentStatus: string
    memberCosts: unknown
    memberPaymentStatus: unknown
    costs: Cost[]
}

/** One paid part of a task's costs: a cost, or, with no cost to show, a share or the task's own part. */
export type PaidTaskCost = {
    taskId: string
    costId?: string
    userId: string | null
    description: string | null
    amount: number
    how: PaidHow | null
}

const piastres = (amount: Money | null | undefined) => Math.round(Number(amount ?? 0) * 100)

/**
 * What of a task's costs is paid, for the Costs page's Employee costs list,
 * which keeps them, marked paid, beside what's still due. Each cost paid back
 * on its own; a share marked paid whole, by its costs where they come to it,
 * or as the share where they don't (older tasks); and, once the task is paid,
 * the part of its cost that's no one's share. A cost added to a payslip or a
 * final settlement shows as on its way. What custody paid of a cost was never
 * owed, so a cost custody paid in full isn't listed. With an employee picked,
 * their costs only.
 */
export function paidTaskCosts(task: PaidTask, employeeId?: string | null): PaidTaskCost[] {
    const shares = asRecord(task.memberCosts)
    const statuses = asRecord(task.memberPaymentStatus)
    const taskPaid = task.paymentStatus === "PAID"
    const rows: PaidTaskCost[] = []

    for (const [userId, share] of Object.entries(shares)) {
        if (employeeId && userId !== employeeId) continue
        if (piastres(share as Money) <= 0) continue
        const costs = task.costs
            .filter(cost => cost.authorId === userId)
            .map(cost => ({ cost, net: piastres(cost.amount) - piastres(cost.fromAdvance) }))
            .filter(({ net }) => net > 0)
        const sharePaid = taskPaid || statuses[userId] === "PAID"

        for (const { cost, net } of costs) {
            const how = howPaid(cost, userId)
            if (how) rows.push({ taskId: task.id, costId: cost.id, userId, description: cost.description, amount: net / 100, how })
        }
        if (!sharePaid) continue
        // Marked paid with the share: each cost not paid back on its own,
        // or, where the costs don't come to the share, the share itself.
        const byShare = costs.filter(({ cost }) => !howPaid(cost, userId))
        const listed = costs.reduce((sum, { net }) => sum + net, 0)
        if (listed === piastres(share as Money)) {
            for (const { cost, net } of byShare) {
                rows.push({ taskId: task.id, costId: cost.id, userId, description: cost.description, amount: net / 100, how: null })
            }
        } else if (byShare.length === costs.length) {
            rows.push({ taskId: task.id, userId, description: null, amount: piastres(share as Money) / 100, how: null })
        }
    }

    if (taskPaid && !employeeId) {
        const own = unallocatedCost(task.totalCost, shares)
        if (own > 0) rows.push({ taskId: task.id, userId: null, description: null, amount: own, how: null })
    }
    return rows
}

/** A cost's own payment, where it was paid back to whoever spent it, or added to their payslip or settlement. */
function howPaid(cost: Cost, userId: string): PaidHow | null {
    const payment = cost.reimbursement
    if (!payment || payment.userId !== userId) return null
    const way = payment.payWay as PaidHow["payWay"]
    const queued = payment.status === "APPROVED" && (
        (way === "PAYSLIP" && payment.payslipYear !== null && payment.payslipMonth !== null) || way === "SETTLEMENT")
    if (payment.status !== "PAID" && !queued) return null
    return {
        status: payment.status === "PAID" ? "PAID" : "APPROVED",
        payWay: way,
        fromCustody: payment.fromCustody == null ? null : (piastres(payment.fromCustody) / 100).toFixed(2),
        paidAt: payment.paidAt ?? null,
        payslip: payment.payslipYear !== null && payment.payslipMonth !== null ? { year: payment.payslipYear, month: payment.payslipMonth } : null,
    }
}
