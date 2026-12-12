import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isApproved } from "@/lib/rating"
import { mayFinishNestedTask } from "@/lib/nested-task-access"
import type { Actor } from "@/lib/permissions/can"
import { AuditLogService } from "./audit-log.service"

const scope = { select: { id: true, status: true, companyId: true, assignees: { select: { id: true, teamLeaderId: true } } } } as const

/** Caller holds the task row. A finisher locks all member rows before setting this timestamp. */
export async function assertNestedTaskOpen(tx: Prisma.TransactionClient, task: {
    nestedUnderTaskId: string | null
    nestedFinishedAt?: Date | null
}) {
    const root = task.nestedUnderTaskId
        ? await tx.task.findUnique({ where: { id: task.nestedUnderTaskId }, select: { nestedFinishedAt: true } })
        : task
    if (root?.nestedFinishedAt) throw new Error("NESTED_TASK_GROUP_FINISHED")
}

export async function finishNestedTask(originalId: string, actor: Actor) {
    if (!actor.id) throw new Error("ACCESS_DENIED")
    return prisma.$transaction(async tx => {
        if (actor.role === "SUPER_ADMIN") {
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${originalId} FOR UPDATE`
        } else {
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${originalId} AND "companyId" = ${actor.companyId ?? ""} FOR UPDATE`
        }
        const original = await tx.task.findUnique({
            where: { id: originalId },
            select: { ...scope.select, nestedUnderTaskId: true, nestedFinishedAt: true },
        })
        if (!original || original.nestedUnderTaskId || !mayFinishNestedTask(actor, original)) {
            throw new Error("NESTED_TASK_NOT_FOUND")
        }

        // The root lock serializes additions. The member locks serialize
        // decisions, reassignments and removals until this transaction commits.
        await tx.$queryRaw`SELECT id FROM "Task" WHERE "nestedUnderTaskId" = ${originalId} ORDER BY id FOR UPDATE`
        const linked = await tx.task.findMany({ where: { nestedUnderTaskId: originalId }, ...scope })
        if (!linked.length || linked.some(task => task.companyId !== original.companyId || !mayFinishNestedTask(actor, task))) {
            throw new Error("NESTED_TASK_NOT_FOUND")
        }
        if (original.nestedFinishedAt) return original.nestedFinishedAt
        if (![original, ...linked].every(task => isApproved(task.status))) throw new Error("NESTED_TASK_APPROVALS_PENDING")

        const nestedFinishedAt = new Date()
        await tx.task.update({ where: { id: originalId }, data: { nestedFinishedAt } })
        await AuditLogService.log("FINISH_NESTED_TASK", "TASK", originalId, {
            tx,
            userId: actor.role === "SUPER_ADMIN" ? null : actor.id,
            superAdminId: actor.role === "SUPER_ADMIN" ? actor.id : null,
        })
        return nestedFinishedAt
    })
}
