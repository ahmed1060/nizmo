import type { Prisma } from "@prisma/client"

/**
 * Tells each person their expense was paid back, in the transaction that paid
 * it. Once for each expense: a month approved again after its approval was
 * rolled back pays the same ones, and nobody was told they were due again
 * (LATER_CHANGES_PLAN.md §7.85). One told since that its payment was rolled
 * back (§7.66) is told it's paid again.
 */
export async function tellPaidBack(tx: Prisma.TransactionClient, paid: readonly { id: string; userId: string }[]): Promise<void> {
    if (paid.length === 0) return
    const last = await tx.notification.findMany({
        where: { type: "EXPENSE_RESULT", relatedId: { in: paid.map(e => e.id) }, userId: { in: [...new Set(paid.map(e => e.userId))] } },
        orderBy: { createdAt: "desc" }, distinct: ["relatedId", "userId"], select: { relatedId: true, userId: true, messageKey: true },
    })
    const knows = new Set(last.filter(n => n.messageKey === "notice_expense_paid").map(n => `${n.relatedId}:${n.userId}`))
    const { NotificationService } = await import("./notification.service")
    for (const { id, userId } of paid) {
        if (!knows.has(`${id}:${userId}`)) await NotificationService.notifyMany([userId], "EXPENSE_RESULT", { key: "notice_expense_paid" }, id, tx)
    }
}
