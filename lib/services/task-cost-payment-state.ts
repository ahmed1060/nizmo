import type { Prisma } from "@prisma/client"
import { allSharesPaid } from "@/lib/cost-shares"
import { asRecord } from "@/lib/costs-total"
import { toMinor } from "@/lib/payroll"
import { isApproved } from "@/lib/rating"
import { isReviewed } from "@/lib/task-reviewed"
import { paidRatingState, tellCompletedUnrated } from "./optional-rating.service"
import { CashAdvanceService, type Mover } from "./cash-advance.service"

export async function updateReimbursedTaskShares(
    tx: Prisma.TransactionClient,
    receipts: readonly { taskId: string; userId: string }[],
    payer: Mover,
) {
    if (!receipts.length) return
    const recipients = new Map<string, Set<string>>()
    for (const item of receipts) {
        const people = recipients.get(item.taskId) ?? new Set<string>()
        people.add(item.userId)
        recipients.set(item.taskId, people)
    }
    const ids = [...recipients.keys()].sort()
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ANY(${ids}) ORDER BY id FOR NO KEY UPDATE`
    const tasks = await tx.task.findMany({
        where: { id: { in: ids } },
        orderBy: { id: "asc" },
        select: {
            id: true, title: true, status: true, companyId: true, ratingDue: true, ratingOptional: true, completedUnratedAt: true,
            totalCost: true, memberCosts: true, memberPaymentStatus: true, assignees: { select: { id: true } },
            _count: { select: { ratings: true } },
            costs: { select: { authorId: true, amount: true, fromAdvance: true, reimbursement: { select: { status: true, amount: true, userId: true } } } },
        },
    })
    const released: { companyId: string; part: { taskId: string; clientId: null } }[] = []
    for (const task of tasks) {
        const paid = Object.fromEntries(Object.entries(asRecord(task.memberPaymentStatus)).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
        const shares = asRecord(task.memberCosts)
        let changed = false
        for (const userId of recipients.get(task.id) ?? []) {
            const share = Number(shares[userId] ?? 0)
            if (!(share > 0) || paid[userId] === "PAID") continue
            const costs = task.costs.filter(cost => cost.authorId === userId)
            let reconciled = 0
            let covered = 0
            for (const cost of costs) {
                const part = toMinor(cost.amount.toString()) - toMinor(cost.fromAdvance.toString())
                reconciled += part
                if (cost.reimbursement?.status === "PAID" && cost.reimbursement.userId === userId) {
                    if (toMinor(cost.reimbursement.amount.toString()) === part) covered += part
                }
            }
            if (covered === toMinor(share) && reconciled === covered) {
                paid[userId] = "PAID"
                changed = true
            }
        }
        if (!changed) continue
        // A removed person's part can be paid before the task's own review
        // (task transfer in place), by any way of paying. That marks the
        // person's share only: the task itself is paid after its review,
        // read here from the task, not from the caller (Codex on PR 562).
        const allPaid = isReviewed(task.status) && allSharesPaid(shares, paid, task.totalCost)
        // Paid in full the way the task's own payment is: an optional rating
        // not given completes it unrated, and its people are told (Codex on PR 524).
        const after = paidRatingState(task, task.ratingDue && task._count.ratings > 0, new Date())
        await tx.task.update({
            where: { id: task.id },
            data: {
                memberPaymentStatus: paid,
                ...(allPaid && { paymentStatus: "PAID", ...after.data }),
            },
        })
        if (allPaid && after.newlyCompletedUnrated) await tellCompletedUnrated(tx, "TASK", [task])
        if (task.companyId && allPaid && !isApproved(task.status)) {
            released.push({ companyId: task.companyId, part: { taskId: task.id, clientId: null } })
        }
    }

    await CashAdvanceService.moveParts(tx, released, "TASK_PAID", payer)
}
