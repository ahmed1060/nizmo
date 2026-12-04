import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { scopesToTeam } from "@/lib/team-scope"
import { isTeamWork } from "@/lib/security"
import { countingDeadline, extendDaysOf, EXTEND_REASON_MAX, moreTimeReasonOf } from "@/lib/deadline-extension"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import { holdersOf } from "@/lib/permissions/holders"
import { sessionHasModule } from "@/lib/features/require"
import { extendLocked, lockedForExtending } from "./obligation.service"

/**
 * Asking for more time (LATER_CHANGES_PLAN.md §7.34, 34b-1; DESIGN.md, Asking
 * for more time on an obligation). Its person asks for days on their own
 * obligation once the date that counts has passed; whoever may extend it
 * decides, on the Requests page. Approving extends it through Extend
 * deadline's own step (`extendLocked`), so the two can't read differently.
 */

/** A rejection's reason: trimmed, up to 500 characters; none when empty. */
function rejectionOf(raw: unknown): string | null {
    const reason = typeof raw === "string" ? raw.trim() : ""
    if (reason.length > EXTEND_REASON_MAX) throw new Error("EXTEND_REASON_TOO_LONG")
    return reason || null
}

/**
 * Whoever may decide a request for more time on it: in its company, those
 * holding Extend obligations' deadlines over all of it, and those holding it
 * over their team where the team is on it, as `decide` reaches them; one of
 * its people too, only never whoever asked.
 */
async function decidersOf(db: any, companyId: string, people: { id: string; teamLeaderId: string | null }[], askerId: string): Promise<string[]> {
    const team = [...new Set(people.flatMap(p => [p.id, p.teamLeaderId]).filter((id): id is string => !!id))]
    const rows = await db.user.findMany({
        where: {
            companyId,
            id: { not: askerId },
            OR: [holdersOf("obligations.extend", "COMPANY"), { id: { in: team }, ...holdersOf("obligations.extend", "TEAM") }],
        },
        select: { id: true },
    })
    return rows.map((r: { id: string }) => r.id)
}

/** Requests for more time on obligations are the Obligations module's, as asking for one is. */
function needsObligations(session: any) {
    if (!sessionHasModule(session, "OBLIGATIONS")) throw new Error("ACCESS_DENIED")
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
            const told = await decidersOf(tx, current.companyId!, current.assignees, userId)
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
        needsObligations(session)
        return prisma.$transaction(async (tx) => {
            const request = await tx.deadlineRequest.findUnique({ where: { id }, select: { userId: true, status: true } })
            if (!request) throw new Error("REQUEST_NOT_FOUND")
            if (request.userId !== userId) throw new Error("ACCESS_DENIED")
            // Decided or withdrawn already, or meanwhile: refused here.
            const moved = await tx.deadlineRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", withdrawnAt: new Date() } })
            if (moved.count === 0) throw new Error("REQUEST_DECIDED")
            return { id }
        })
    }

    /**
     * Decided by whoever holds Extend obligations' deadlines over it (a team's
     * reaches the team's), in its company, never their own. Approved, it's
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
        needsObligations(session)

        return prisma.$transaction(async (tx) => {
            const first = await tx.deadlineRequest.findUnique({ where: { id }, select: { obligationId: true } })
            if (!first) throw new Error("REQUEST_NOT_FOUND")
            if (!first.obligationId) throw new Error("REQUEST_NOT_FOUND")
            // The obligation's lock first, as everything that extends it takes it, then the request as it now is.
            const current = await lockedForExtending(tx, first.obligationId)
            if (!current) throw new Error("OBLIGATION_NOT_FOUND")
            const request = await tx.deadlineRequest.findUnique({ where: { id }, select: { userId: true, status: true, days: true, reason: true, companyId: true } })
            if (!request) throw new Error("REQUEST_NOT_FOUND")
            if (!superAdmin && (request.companyId !== session.user.companyId || current.companyId !== session.user.companyId)) throw new Error("ACCESS_DENIED")
            if (!superAdmin && (!can(session.user, "obligations.extend")
                || (scopesToTeam(session.user, "obligations.extend") && !isTeamWork(current.assignees, userId)))) throw new Error("ACCESS_DENIED")
            if (request.userId === userId) throw new Error("SELF_DECISION_FORBIDDEN")
            if (request.status !== "PENDING") throw new Error("REQUEST_DECIDED")

            const timeZone = current.company?.timezone || DEFAULT_TIME_ZONE
            const to = approve
                ? await extendLocked(tx, current, { days: request.days, reason: request.reason, actorId: userId, superAdmin, quiet: [request.userId], requestId: id })
                : null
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
