import type { Prisma } from "@prisma/client"
import { statusAfterPaid } from "@/lib/rating"
import { noticeRow } from "@/lib/notice-row"
import type { WorkKind } from "./rating.service"

export type OptionalRatingSettings = { taskRatingOptional?: boolean; obligationRatingOptional?: boolean }
type CompletedWork = { id: string; title: string; assignees: { id: string }[] }

const completedSelect = { id: true, title: true, assignees: { select: { id: true } } } as const

/** Serialize approvals against a setting change before either takes work locks. */
export async function lockRatingApproval(tx: Prisma.TransactionClient, kind: WorkKind, id: string) {
    if (kind === "TASK") {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('optional-rating:' || "companyId", 0))::text
            FROM "Task" WHERE id = ${id} AND "companyId" IS NOT NULL`
    } else {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('optional-rating:' || "companyId", 0))::text
            FROM "Obligation" WHERE id = ${id} AND "companyId" IS NOT NULL`
    }
}

export async function lockRatingSettings(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('optional-rating:' || ${companyId}, 0))::text`
}

export async function tellCompletedUnrated(tx: Prisma.TransactionClient, kind: WorkKind, work: CompletedWork[]) {
    if (!work.length) return
    const key = kind === "TASK" ? "notice_task_completed_unrated" : "notice_obligation_completed_unrated"
    await tx.notification.createMany({
        data: work.flatMap(row => row.assignees.map(a => ({
            userId: a.id, type: `${kind}_COMPLETED_UNRATED`,
            ...noticeRow({ key, params: { title: row.title } }), relatedId: row.id,
        }))),
    })
}

/** Convert work which was waiting, under the same commit as enabling the switch. */
export async function applyOptionalRatings(tx: Prisma.TransactionClient, companyId: string, settings: OptionalRatingSettings) {
    const at = new Date()
    if (settings.taskRatingOptional) {
        // Lock Approved as well: a final payment can move one into Awaiting rating.
        // Match the bulk-payment lock order.
        await tx.$queryRaw`SELECT id FROM "Task" WHERE "companyId" = ${companyId} AND "ratingDue"
            AND status IN ('APPROVED', 'AWAITING_RATING') ORDER BY id FOR NO KEY UPDATE`
        const waiting = await tx.task.findMany({ where: { companyId, status: "AWAITING_RATING" }, select: completedSelect })
        const taskIds = waiting.map(row => row.id)
        await tx.task.updateMany({ where: { companyId, ratingDue: true, status: "APPROVED" }, data: { ratingOptional: true } })
        if (taskIds.length) {
            await tx.task.updateMany({ where: { id: { in: taskIds } }, data: { status: "COMPLETED", ratingOptional: true, completedUnratedAt: at } })
            await tx.ratingLater.deleteMany({ where: { taskId: { in: taskIds } } })
            await tellCompletedUnrated(tx, "TASK", waiting)
        }
    }
    if (settings.obligationRatingOptional) {
        await tx.$queryRaw`SELECT id FROM "Obligation" WHERE "companyId" = ${companyId}
            AND status = 'AWAITING_RATING' ORDER BY id FOR NO KEY UPDATE`
        const waiting = await tx.obligation.findMany({ where: { companyId, status: "AWAITING_RATING" }, select: completedSelect })
        const obligationIds = waiting.map(row => row.id)
        if (obligationIds.length) {
            await tx.obligation.updateMany({ where: { id: { in: obligationIds } }, data: { status: "COMPLETED", completedUnratedAt: at } })
            await tx.ratingLater.deleteMany({ where: { obligationId: { in: obligationIds } } })
            await tellCompletedUnrated(tx, "OBLIGATION", waiting)
        }
    }
}

export function paidRatingState(task: {
    ratingDue: boolean; ratingOptional: boolean; completedUnratedAt: Date | null
}, rated: boolean, at: Date) {
    const newlyCompletedUnrated = task.ratingDue && task.ratingOptional && !rated && !task.completedUnratedAt
    return {
        newlyCompletedUnrated,
        data: {
            status: statusAfterPaid(task.ratingDue, rated, task.ratingOptional),
            ...(newlyCompletedUnrated && { completedUnratedAt: at }),
        },
    }
}
