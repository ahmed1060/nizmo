import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { scopesToTeam } from "@/lib/team-scope"
import { isTeamWork } from "@/lib/security"
import { countingDeadline, extendDaysOf, EXTEND_REASON_MAX, moreTimeReasonOf } from "@/lib/deadline-extension"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import { holdersOf } from "@/lib/permissions/holders"
import { sessionHasModule } from "@/lib/features/require"
import { extendLocked, lockedForExtending } from "./obligation.service"
import { extendTaskLocked, lockedTaskForExtending } from "./task.service"
import { AuditLogService } from "./audit-log.service"

/**
 * Asking for more time (LATER_CHANGES_PLAN.md §7.34, 34b-1; DESIGN.md, Asking
 * for more time on an obligation). Its person asks for days on their own
 * obligation once the date that counts has passed; whoever may extend it
 * decides, on the Requests page. Approving extends it through Extend
 * deadline's own step (`extendLocked`), so the two can't read differently.
 * A task's the same way (34b-2; DESIGN.md, Asking for more time on a task),
 * with the Tasks module's permissions and `extendTaskLocked`.
 */

/** A rejection's reason: trimmed, up to 500 characters; none when empty. */
function rejectionOf(raw: unknown): string | null {
    const reason = typeof raw === "string" ? raw.trim() : ""
    if (reason.length > EXTEND_REASON_MAX) throw new Error("EXTEND_REASON_TOO_LONG")
    return reason || null
}

type Extend = "obligations.extend" | "tasks.extend"

/**
 * Whoever may decide a request for more time on it: in its company, those
 * holding Extend deadlines (the obligations' or the tasks') over all of it,
 * and those holding it over their team where the team is on it, as `decide`
 * reaches them; one of its people too, only never whoever asked.
 */
async function decidersOf(db: any, permission: Extend, companyId: string, people: { id: string; teamLeaderId: string | null }[], askerId: string): Promise<string[]> {
    const team = [...new Set(people.flatMap(p => [p.id, p.teamLeaderId]).filter((id): id is string => !!id))]
    const rows = await db.user.findMany({
        where: {
            companyId,
            id: { not: askerId },
            OR: [holdersOf(permission, "COMPANY"), { id: { in: team }, ...holdersOf(permission, "TEAM") }],
        },
        select: { id: true },
    })
    return rows.map((r: { id: string }) => r.id)
}

/** A request for more time is its item's module's, as asking for one is: an obligation's the Obligations module's, a task's the Tasks module's. */
function needsModuleOf(session: any, request: { taskId: string | null }) {
    if (!sessionHasModule(session, request.taskId ? "TASKS" : "OBLIGATIONS")) throw new Error("ACCESS_DENIED")
}

function nameOf(session: any): string {
    return typeof session.user.name === "string" ? session.user.name : ""
}

export class DeadlineRequestService {
    /**
     * Asked by its person, holding Ask for more time on obligations, on their
     * own obligation in their company, while it's Pending or In progress and
     * past the date that counts: whole days from 1 to 30 and a reason. One of
     * theirs waits at a time. Whoever may extend it is told.
     */
    static async ask(obligationId: string, input: { days?: unknown; reason?: unknown }, session: any) {
        const userId: string = session.user.id
        const days = extendDaysOf(input.days)
        if (days === null) throw new Error("EXTEND_DAYS_INVALID")
        const reason = moreTimeReasonOf(input.reason)
        if (reason === null) throw new Error("MORE_TIME_REASON_NEEDED")

        return prisma.$transaction(async (tx) => {
            // Under the obligation's lock, as extending it is: reassigned or moved meanwhile, it's read as it now is.
            const current = await lockedForExtending(tx, obligationId)
            if (!current) throw new Error("OBLIGATION_NOT_FOUND")
            if (current.companyId !== session.user.companyId || !can(session.user, "obligations.ask_time")
                || !current.assignees.some(a => a.id === userId)) throw new Error("ACCESS_DENIED")
            if (!["PENDING", "IN_PROGRESS"].includes(current.status)) throw new Error("NOT_EXTENDABLE")
            if (countingDeadline(current).getTime() > Date.now()) throw new Error("NOT_PAST_DEADLINE")
            const waiting = await tx.deadlineRequest.count({ where: { userId, obligationId, status: "PENDING" } })
            if (waiting > 0) throw new Error("MORE_TIME_ALREADY_ASKED")

            const created = await tx.deadlineRequest.create({
                data: { companyId: current.companyId!, userId, obligationId, days, reason },
                select: { id: true },
            })
            await AuditLogService.log("REQUEST_MORE_TIME", "DEADLINE_REQUEST", created.id, {
                tx, companyId: current.companyId, userId, details: { title: current.title, obligationId, days, reason },
            })
            const told = await decidersOf(tx, "obligations.extend", current.companyId!, current.assignees, userId)
            if (told.length > 0) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notifyMany(told, "MORE_TIME_ASKED",
                    { key: "notice_more_time_asked" as never, params: { name: nameOf(session), title: current.title } },
                    created.id, tx)
            }
            return created
        })
    }

    /**
     * The same, on a task (34b-2): asked by its person, holding Ask for more
     * time on tasks, with the Tasks module, on their own task in their
     * company, while it's Pending or In progress and past the date that
     * counts. Whoever holds Extend tasks' deadlines over it is told.
     */
    static async askTask(taskId: string, input: { days?: unknown; reason?: unknown }, session: any) {
        const userId: string = session.user.id
        const days = extendDaysOf(input.days)
        if (days === null) throw new Error("EXTEND_DAYS_INVALID")
        const reason = moreTimeReasonOf(input.reason)
        if (reason === null) throw new Error("MORE_TIME_REASON_NEEDED")
        if (!sessionHasModule(session, "TASKS")) throw new Error("ACCESS_DENIED")

        return prisma.$transaction(async (tx) => {
            // Under the task's lock, as extending it is: reassigned or moved meanwhile, it's read as it now is.
            const current = await lockedTaskForExtending(tx, taskId)
            if (!current) throw new Error("TASK_NOT_FOUND")
            if (current.companyId !== session.user.companyId || !can(session.user, "tasks.ask_time")
                || !current.assignees.some(a => a.id === userId)) throw new Error("ACCESS_DENIED")
            if (!["PENDING", "IN_PROGRESS"].includes(current.status)) throw new Error("NOT_EXTENDABLE")
            if (countingDeadline(current).getTime() > Date.now()) throw new Error("NOT_PAST_DEADLINE")
            const waiting = await tx.deadlineRequest.count({ where: { userId, taskId, status: "PENDING" } })
            if (waiting > 0) throw new Error("MORE_TIME_ALREADY_ASKED")

            const created = await tx.deadlineRequest.create({
                data: { companyId: current.companyId!, userId, taskId, days, reason },
                select: { id: true },
            })
            await AuditLogService.log("REQUEST_MORE_TIME", "DEADLINE_REQUEST", created.id, {
                tx, companyId: current.companyId, userId, details: { title: current.title, taskId, days, reason },
            })
            const told = await decidersOf(tx, "tasks.extend", current.companyId!, current.assignees, userId)
            if (told.length > 0) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notifyMany(told, "MORE_TIME_ASKED",
                    { key: "notice_more_time_asked" as never, params: { name: nameOf(session), title: current.title } },
                    created.id, tx)
            }
            return created
        })
    }

    /** Taken back by whoever asked, while it waits. */
    static async withdraw(id: string, session: any) {
        const userId: string = session.user.id
        return prisma.$transaction(async (tx) => {
            const request = await tx.deadlineRequest.findUnique({ where: { id }, select: {
                userId: true, status: true, taskId: true, obligationId: true, companyId: true, days: true,
                task: { select: { title: true } }, obligation: { select: { title: true } },
            } })
            if (!request) throw new Error("REQUEST_NOT_FOUND")
            needsModuleOf(session, request)
            if (request.userId !== userId) throw new Error("ACCESS_DENIED")
            // Decided or withdrawn already, or meanwhile: refused here.
            const moved = await tx.deadlineRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", withdrawnAt: new Date() } })
            if (moved.count === 0) throw new Error("REQUEST_DECIDED")
            await AuditLogService.log("WITHDRAW_MORE_TIME", "DEADLINE_REQUEST", id, {
                tx, companyId: request.companyId, userId,
                details: {
                    title: (request.task ?? request.obligation)?.title, days: request.days,
                    ...(request.taskId ? { taskId: request.taskId } : { obligationId: request.obligationId }),
                },
            })
            return { id }
        })
    }

    /**
     * Decided by whoever holds Extend obligations' deadlines over it, or Extend
     * tasks' deadlines over a task (a team's reaches the team's), in its
     * company, with its module, never their own. Approved, it's
     * extended by its days through Extend deadline's own step, from the day
     * it's approved, with the reason it was asked with; refused as that step
     * refuses when it can't be extended any more, and it still waits. Rejected,
     * with a reason or none. Whoever asked is told either way. Decided once.
     */
    static async decide(id: string, input: { approve?: unknown; reason?: unknown }, session: any) {
        const userId: string = session.user.id
        const superAdmin = session.user.role === "SUPER_ADMIN"
        const approve = input.approve === true
        const rejection = approve ? null : rejectionOf(input.reason)

        return prisma.$transaction(async (tx) => {
            const first = await tx.deadlineRequest.findUnique({ where: { id }, select: { obligationId: true, taskId: true } })
            if (!first) throw new Error("REQUEST_NOT_FOUND")
            needsModuleOf(session, first)
            // The item's lock first, as everything that extends it takes it, then the request as it now is.
            const permission: Extend = first.taskId ? "tasks.extend" : "obligations.extend"
            const current = first.taskId
                ? await lockedTaskForExtending(tx, first.taskId)
                : first.obligationId ? await lockedForExtending(tx, first.obligationId) : null
            if (!current) throw new Error(first.taskId ? "TASK_NOT_FOUND" : first.obligationId ? "OBLIGATION_NOT_FOUND" : "REQUEST_NOT_FOUND")
            const request = await tx.deadlineRequest.findUnique({ where: { id }, select: { userId: true, status: true, days: true, reason: true, companyId: true } })
            if (!request) throw new Error("REQUEST_NOT_FOUND")
            if (!superAdmin && (request.companyId !== session.user.companyId || current.companyId !== session.user.companyId)) throw new Error("ACCESS_DENIED")
            if (!superAdmin && (!can(session.user, permission)
                || (scopesToTeam(session.user, permission) && !isTeamWork(current.assignees, userId)))) throw new Error("ACCESS_DENIED")
            if (request.userId === userId) throw new Error("SELF_DECISION_FORBIDDEN")
            if (request.status !== "PENDING") throw new Error("REQUEST_DECIDED")

            const timeZone = current.company?.timezone || DEFAULT_TIME_ZONE
            const how = { days: request.days, reason: request.reason, actorId: userId, superAdmin, quiet: [request.userId], requestId: id }
            const to = !approve ? null
                : first.taskId
                    ? await extendTaskLocked(tx, current as NonNullable<Awaited<ReturnType<typeof lockedTaskForExtending>>>, { ...how, actorName: session.user.name })
                    : await extendLocked(tx, current as NonNullable<Awaited<ReturnType<typeof lockedForExtending>>>, how)
            const decided = await tx.deadlineRequest.updateMany({
                where: { id, status: "PENDING" },
                data: {
                    status: approve ? "APPROVED" : "REJECTED",
                    decidedById: superAdmin ? null : userId,
                    decidedAt: new Date(),
                    rejectionReason: rejection,
                    extendedTo: to,
                },
            })
            if (decided.count === 0) throw new Error("REQUEST_DECIDED")
            // Approved, extending it is its entry, with this request's id.
            if (!approve) await AuditLogService.log("REJECT_MORE_TIME", "DEADLINE_REQUEST", id, {
                tx, companyId: request.companyId, userId: superAdmin ? null : userId, superAdminId: superAdmin ? userId : null,
                details: {
                    title: current.title, days: request.days, reason: request.reason, forUserId: request.userId, rejectionReason: rejection,
                    ...(first.taskId ? { taskId: first.taskId } : { obligationId: first.obligationId }),
                },
            })

            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany([request.userId], approve ? "MORE_TIME_APPROVED" : "MORE_TIME_REJECTED",
                to
                    ? { key: "notice_more_time_approved" as never, params: { title: current.title, date: { date: `${calendarDateStr(to, timeZone)}T00:00:00.000Z` } } }
                    : { key: (rejection ? "notice_more_time_rejected" : "notice_more_time_rejected_plain") as never, params: { title: current.title, ...(rejection ? { reason: rejection } : {}) } },
                id, tx)
            return { id, extendedTo: to }
        })
    }
}
