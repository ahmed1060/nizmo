import type { Prisma } from "@prisma/client"
import { taskCostsForPayment } from "@/lib/task-cost-reimbursement"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import type { Mover } from "./cash-advance.service"
import { updateReimbursedTaskShares } from "./task-cost-payment-state"

/**
 * Pays, in cash, each cost of the part someone taken off the task handed in
 * that isn't paid yet, and marks their share paid from those payments. Costs
 * that don't add up to their share are left to the Costs page.
 */
export async function payPartCosts(tx: Prisma.TransactionClient, id: string, personId: string, payer: Mover) {
    const task = await tx.task.findUnique({
        where: { id },
        select: {
            id: true, companyId: true, title: true, totalCost: true, memberCosts: true, memberPaymentStatus: true,
            company: { select: { timezone: true } },
            formerAssignees: { where: { id: personId }, select: { id: true, companyId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } } },
            costs: { where: { authorId: personId }, select: {
                id: true, authorId: true, description: true, amount: true, fromAdvance: true, createdAt: true,
                reimbursement: { select: { id: true, paidAt: true, userId: true, amount: true, status: true, payWay: true, payslipYear: true, payslipMonth: true } },
            } },
        },
    })
    if (!task?.companyId) throw new Error("TASK_NOT_FOUND")
    const companyId = task.companyId
    const rows = taskCostsForPayment({ ...task, assignees: task.formerAssignees }, personId)
    if (rows.some(row => row.kind !== "cost" || row.reopenedReceiptId)) throw new Error("PART_COSTS_UNRECONCILED")
    // Nothing left to pay: their share is marked from what was paid already.
    const now = new Date()
    const recordedBy = payer.role === "SUPER_ADMIN" ? null : payer.id
    const timezone = task.company?.timezone || DEFAULT_TIME_ZONE
    for (const row of rows) {
        if (row.kind !== "cost") continue
        const cost = task.costs.find(item => item.id === row.costId)
        if (!cost) throw new Error("PAYMENT_LIST_CHANGED")
        const amount = row.amount.toFixed(2)
        const day = calendarDateStr(cost.createdAt, timezone)
        const ledger = await tx.expense.create({
            data: {
                companyId, userId: personId, taskCostId: cost.id, amount,
                spentOn: new Date(`${day}T00:00:00Z`), purpose: (cost.description?.trim() || task.title.trim() || id).slice(0, 200),
                addedById: recordedBy, decidedAt: now, decidedById: recordedBy,
                status: "PAID", payWay: "CASH", paidAt: now, paidById: recordedBy,
            },
            select: { id: true },
        })
        await tx.auditLog.create({
            data: {
                action: "PAY_EXPENSE", entityType: "EXPENSE", entityId: ledger.id, companyId,
                userId: recordedBy, superAdminId: recordedBy ? null : payer.id,
                details: { companyId, taskId: id, costId: cost.id, forUserId: personId, amount, way: "CASH" },
            },
        })
    }
    await updateReimbursedTaskShares(tx, [{ taskId: id, userId: personId }], payer)
}

