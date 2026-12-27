import { prisma } from "@/lib/prisma"
import { decidedBySaved } from "@/lib/decided-by"
import { can, canCompanyWide } from "@/lib/permissions/can"
import { noticeRow } from "@/lib/notice-row"
import { sessionParam } from "@/lib/notice-names"
import { EXTEND_REASON_MAX } from "@/lib/deadline-extension"
import { TASK_NOTE_MAX } from "@/lib/new-task"
import { partOf, partsOf, type FormerPart, type PartStatus } from "@/lib/former-parts"
import { CashAdvanceService } from "./cash-advance.service"
import { taskReviewersOf } from "./work-notices"
import { LOCK_WAIT } from "./attendance-lock"

/**
 * What's done with the part someone taken off a task in a transfer hands in
 * (task transfer in place, PR 2; lib/former-parts.ts): they hand it in; a
 * reviewer approves it, which pays their costs then, or sends it back with a
 * reason, the transfer standing; or closes one not handed in, for them, with
 * what's on it, which pays them too.
 */
export const PART_ACTIONS = ["SUBMIT", "APPROVE", "REJECT", "CLOSE"] as const
export type PartAction = typeof PART_ACTIONS[number]

/** Which part each act takes: handed in once open or sent back; decided once handed in. */
const FROM: Record<PartAction, readonly PartStatus[]> = {
    SUBMIT: ["OPEN", "REJECTED"],
    APPROVE: ["SUBMITTED"],
    REJECT: ["SUBMITTED"],
    CLOSE: ["OPEN", "REJECTED"],
}

const LOGGED: Record<PartAction, string> = {
    SUBMIT: "PART_SUBMITTED",
    APPROVE: "PART_APPROVED",
    REJECT: "PART_REJECTED",
    CLOSE: "PART_CLOSED",
}

export class TaskPartService {
    static async act(id: string, session: any, data: any) {
        const action = data?.action as PartAction
        if (!PART_ACTIONS.includes(action)) throw new Error("PART_ACTION_INVALID")
        const actorId: string = session.user.id
        const role = session.user.role
        const superAdmin = role === "SUPER_ADMIN"
        // Handed in by the person themselves; decided about someone named.
        const person: unknown = action === "SUBMIT" ? actorId : data?.userId
        if (typeof person !== "string" || !person) throw new Error("PART_ACTION_INVALID")
        const note = typeof data?.note === "string" ? data.note.trim() : ""
        if (note.length > TASK_NOTE_MAX) throw new Error("WORK_HAND_IN_NOTE_TOO_LONG")
        const reason = typeof data?.reason === "string" ? data.reason.trim() : ""
        if (action === "REJECT" && (!reason || reason.length > EXTEND_REASON_MAX)) throw new Error("PART_REASON_NEEDED")
        // Nobody decides their own part.
        if (action !== "SUBMIT" && person === actorId) throw new Error("SELF_REVIEW_FORBIDDEN")
        const paying = action === "APPROVE" || action === "CLOSE"

        return await prisma.$transaction(async (tx) => {
            const seed = await tx.task.findUnique({ where: { id }, select: { companyId: true } })
            if (!seed) throw new Error("TASK_NOT_FOUND")
            if (!superAdmin && seed.companyId !== session.user.companyId) throw new Error("ACCESS_DENIED")
            // Paying, held in the order a task's review holds them: the
            // company's way of paying, then the task, then the person.
            const { autoReimburseNewTaskCosts, taskReimbursementMethod } = await import("./task-cost-automatic-payment")
            const way = paying && seed.companyId ? await taskReimbursementMethod(tx, seed.companyId) : null
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR NO KEY UPDATE`
            const task = await tx.task.findUnique({
                where: { id },
                select: {
                    title: true, status: true, companyId: true, createdBy: true, comments: true, formerParts: true,
                    assignees: { select: { id: true } },
                    formerAssignees: { select: { id: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
                },
            })
            if (!task) throw new Error("TASK_NOT_FOUND")
            if (task.companyId !== seed.companyId) throw new Error("PAYMENT_LIST_CHANGED")

            const former = task.formerAssignees.find(someone => someone.id === person)
            if (!former) throw new Error("NOT_A_FORMER_ASSIGNEE")
            if (action !== "SUBMIT") {
                // Decided by whoever may review that person's work, as the
                // task's own review is: someone who reviews company-wide and
                // is on the task, or was, doesn't decide its parts.
                if (!can(session.user, "tasks.review", { companyId: task.companyId, userId: former.id, teamLeaderId: former.teamLeaderId })) throw new Error("PART_REVIEW_FORBIDDEN")
                if (canCompanyWide(session.user, "tasks.review") && [...task.assignees, ...task.formerAssignees].some(someone => someone.id === actorId)) throw new Error("SELF_REVIEW_FORBIDDEN")
            }

            const part = partOf(task.formerParts, person)
            if (!FROM[action].includes(part.status)) throw new Error("PART_STATUS_CHANGED")

            const now = new Date()
            const at = now.toISOString()
            const decided = { decidedAt: at, decidedById: actorId, ...(session.user.name ? { decidedByName: session.user.name as string } : {}) }
            const next: FormerPart = action === "SUBMIT"
                ? { status: "SUBMITTED", ...(part.openedAt ? { openedAt: part.openedAt } : {}), submittedAt: at, ...(note ? { note } : {}) }
                : action === "REJECT"
                    ? { ...part, status: "REJECTED", reason, ...decided }
                    : { ...part, status: "APPROVED", ...decided, ...(action === "CLOSE" ? { closed: true } : {}) }
            const parts = partsOf(task.formerParts)
            parts[person] = next

            const comments: any[] = Array.isArray(task.comments) ? [...(task.comments as any[])] : []
            comments.push({
                type: LOGGED[action],
                author: session.user.name,
                authorId: actorId,
                date: at,
                person: { id: former.id, firstName: former.firstName, lastName: former.lastName, firstNameAr: former.firstNameAr, lastNameAr: former.lastNameAr },
                ...(note ? { note } : {}),
                ...(action === "REJECT" ? { reason } : {}),
            })

            await tx.task.update({
                where: { id },
                data: { formerParts: parts as any, comments, lastStatusUpdateBy: decidedBySaved(session.user) },
            })

            // Approved or closed, their costs are paid now, not at the task's
            // review: payable, and paid where the company pays automatically.
            // Before the task's own review, only their share is marked paid;
            // reviewed, it's paid once no share is left, as at its payment.
            if (paying) {
                if (way === "CUSTODY") await CashAdvanceService.lockPerson(tx, person)
                await autoReimburseNewTaskCosts(tx, id, way, { id: actorId, name: session.user.name, role }, { authorId: person })
            }

            if (action === "SUBMIT") {
                // Whoever may review their part, not who handed it in.
                const told = (await taskReviewersOf(tx, { companyId: task.companyId, createdBy: task.createdBy, assignees: [former] })).filter(someone => someone !== actorId)
                const row = noticeRow({ key: "notice_part_submitted", params: { title: task.title, name: sessionParam(session.user) } })
                if (told.length > 0) await tx.notification.createMany({ data: told.map(userId => ({ userId, type: "TASK_SUBMITTED", ...row, relatedId: id })) })
            } else {
                const key = action === "REJECT" ? "notice_part_rejected" : action === "CLOSE" ? "notice_part_closed" : "notice_part_approved"
                const row = noticeRow({ key, params: { title: task.title, ...(action === "REJECT" ? { reason } : {}) } })
                await tx.notification.create({ data: { userId: person, type: "TASK_REVIEWED", ...row, relatedId: id } })
            }

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log(action === "SUBMIT" ? "TASK_PART_SUBMITTED" : action === "APPROVE" ? "TASK_PART_APPROVED" : action === "REJECT" ? "TASK_PART_REJECTED" : "TASK_PART_CLOSED", "TASK", id, {
                tx,
                userId: superAdmin ? null : actorId,
                superAdminId: superAdmin ? actorId : null,
                details: { taskTitle: task.title, targetUserId: person, status: { from: part.status, to: next.status }, ...(reason ? { reason } : {}) },
            })

            return { taskId: id, userId: person, part: next }
        }, LOCK_WAIT)
    }
}
