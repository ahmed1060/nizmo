import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { checkRatings, mayRate, ratingShown, monthOfRatings, type PersonRating, type RatingPage } from "@/lib/rating"
import { noticeRow } from "@/lib/notice-row"
import type { NoticeKey } from "@/lib/notice"
import type { TranslationKey } from "@/lib/translations"
import { calendarParts, startOfDayIn, DEFAULT_TIME_ZONE } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import type { Actor } from "@/lib/permissions/can"
import { grantFor } from "@/lib/permissions/can"

/**
 * Rating finished work (LATER_CHANGES_PLAN.md §7.6; DESIGN.md §5.5): once a
 * task or an obligation is awaiting its rating, whoever may rate it gives
 * each person on it 1 to 10 points for their part, all at once. Their points
 * are added then, once, and it's completed. There's no Rate later any more
 * (§7.56): it stays awaiting its rating until it's rated. The reminders
 * already asked for before that are still sent, the next morning.
 */

export type WorkKind = "TASK" | "OBLIGATION"

const PERMISSION = { TASK: "tasks.rate", OBLIGATION: "obligations.rate" } as const

/** The points as a person reads them, "8 points", in the reader's language and digits. */
export function pointsParam(points: number): { key: TranslationKey } {
    return { key: `rating_points_${points}` as TranslationKey }
}

type Session = { user: Actor & { id: string; name?: string | null } }

/** The piece of work, held: its company, people, status and title. */
async function heldWork(tx: Prisma.TransactionClient, kind: WorkKind, id: string) {
    // Held while it's rated, so two raters can't both rate it, nor its status move meanwhile.
    if (kind === "TASK") await tx.$executeRaw`SELECT 1 FROM "Task" WHERE id = ${id} FOR UPDATE`
    else await tx.$executeRaw`SELECT 1 FROM "Obligation" WHERE id = ${id} FOR UPDATE`
    const select = { companyId: true, status: true, title: true, completedUnratedAt: true, assignees: { select: { id: true, teamLeaderId: true } } } as const
    return kind === "TASK"
        ? withTakenOff(await tx.task.findUnique({ where: { id }, select: { ...select, formerAssignees: select.assignees } }))
        : await tx.obligation.findUnique({ where: { id }, select })
}

/**
 * Everyone rated for a task: those on it, and those it was moved off on the
 * way, rated at its end with the rest. An obligation has only the first.
 */
function withTakenOff<W extends { assignees: { id: string; teamLeaderId: string | null }[]; formerAssignees: { id: string; teamLeaderId: string | null }[] }>(work: W | null) {
    if (!work) return null
    const { formerAssignees, ...rest } = work
    // Each once: someone moved off and put back on is still one person to rate.
    const seen = new Set(work.assignees.map(person => person.id))
    return { ...rest, assignees: [...work.assignees, ...formerAssignees.filter(person => !seen.has(person.id))] }
}

/** Legacy ratings completed the work at the moment the rating was given. */
export function workCompletedIn(period: { gte: Date; lt: Date }): Prisma.WorkRatingWhereInput {
    return { OR: [{ workCompletedAt: period }, { workCompletedAt: null, createdAt: period }] }
}

function completedUnrated(work: { status: string; completedUnratedAt?: Date | null }) {
    return !!work.completedUnratedAt && (work.status === "COMPLETED" || work.status === "ARCHIVED")
}

export class RatingService {
    /**
     * Rates everyone on it, as sent: refused unless it's awaiting its rating,
     * whoever sends it may rate it, and there's a rating for each person on
     * it and no one else, by lib/rating.ts's rules. Then each is kept, their
     * points added to theirs, it's completed, each is told, and nobody is
     * reminded of it any more.
     */
    static async rate(kind: WorkKind, id: string, session: Session, sent: unknown): Promise<{ ratings: PersonRating[] }> {
        return prisma.$transaction(async tx => {
            const work = await heldWork(tx, kind, id)
            if (!work) throw new Error(kind === "TASK" ? "TASK_NOT_FOUND" : "OBLIGATION_NOT_FOUND")
            if (!mayRate(session.user, PERMISSION[kind], work)) throw new Error("RATING_NOT_ALLOWED")
            if (work.status !== "AWAITING_RATING" && !completedUnrated(work)) throw new Error("RATING_NOT_AWAITING")
            const checked = checkRatings(work.assignees.map(a => a.id), sent)
            if (!checked.ok) throw new Error(checked.code)

            const where = kind === "TASK" ? { taskId: id } : { obligationId: id }
            await tx.workRating.createMany({
                // A Super Admin isn't one of the company's people: theirs says when, not who.
                data: checked.ratings.map(r => ({ ...where, userId: r.userId, points: r.points, tags: r.tags, note: r.note, excluded: !!r.excluded, workCompletedAt: work.completedUnratedAt, ratedById: session.user.role === "SUPER_ADMIN" ? null : session.user.id })),
            })
            // Excluded (§7.57): 0 of 0, so nothing is added to theirs.
            for (const r of checked.ratings.filter(r => !r.excluded)) {
                await tx.user.update({ where: { id: r.userId }, data: { totalDifficultyPoints: { increment: r.points } } })
            }
            if (kind === "TASK") await tx.task.update({ where: { id }, data: { status: "COMPLETED", completedUnratedAt: null, lastStatusUpdateBy: `${session.user.role} ${session.user.name ?? ""}`.trim() } })
            else await tx.obligation.update({ where: { id }, data: { status: work.status === "ARCHIVED" ? "ARCHIVED" : "COMPLETED", completedUnratedAt: null, lastStatusUpdateBy: `${session.user.role} ${session.user.name ?? ""}`.trim() } })
            await tx.ratingLater.deleteMany({ where })

            // With its title, so they know which (the older notice, without one, still reads for rows already sent).
            const key: NoticeKey = kind === "TASK" ? "notice_task_rated_titled" : "notice_obligation_rated_titled"
            // Excluded (§7.57): told it doesn't count, not that it was rated 0.
            const excludedKey: NoticeKey = kind === "TASK" ? "notice_task_rating_excluded" : "notice_obligation_rating_excluded"
            await tx.notification.createMany({
                data: checked.ratings.map(r => ({ userId: r.userId, type: `${kind}_RATED`, ...noticeRow(r.excluded ? { key: excludedKey } : { key, params: { title: work.title, points: pointsParam(r.points) } }), relatedId: id })),
            })

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log(kind === "TASK" ? "RATE_TASK" : "RATE_OBLIGATION", kind, id, {
                tx,
                userId: session.user.role !== "SUPER_ADMIN" ? session.user.id : null,
                superAdminId: session.user.role === "SUPER_ADMIN" ? session.user.id : null,
                details: { title: work.title, ratings: checked.ratings.map(r => ({ userId: r.userId, points: r.points, ...(r.excluded && { excluded: true }) })) },
            })
            return { ratings: checked.ratings }
        })
    }

    /**
     * The morning's reminders: each Rate later asked for on an earlier day,
     * the company's day, is sent once, "A task is waiting for your rating:
     * …", if it's still waiting; otherwise it's dropped. How many were sent.
     * One asked for today, even just before the run, waits for the next
     * morning's, as the card said (review on PR 457). Rate later is gone
     * (§7.56), so this only sends those asked for before then, and then
     * finds none.
     */
    static async remind(now = new Date()): Promise<number> {
        const settings = await prisma.systemSettings.findUnique({ where: { id: "default" }, select: { defaultTimezone: true } })
        const company = { select: { timezone: true } } as const
        const asked = await prisma.ratingLater.findMany({
            where: { createdAt: { lt: now } },
            select: { id: true, userId: true, taskId: true, obligationId: true, createdAt: true, task: { select: { status: true, title: true, company } }, obligation: { select: { status: true, title: true, company } } },
        })
        const due = asked.filter(row => {
            const zone = resolveTimeZone((row.task ?? row.obligation)?.company?.timezone, settings?.defaultTimezone)
            return row.createdAt < startOfDayIn(now, zone)
        })
        let sent = 0
        for (const row of due) {
            const work = row.task ?? row.obligation
            await prisma.$transaction(async tx => {
                // Gone already if another run took it.
                const taken = await tx.ratingLater.deleteMany({ where: { id: row.id } })
                if (taken.count === 0 || work?.status !== "AWAITING_RATING") return
                const kind: WorkKind = row.taskId ? "TASK" : "OBLIGATION"
                await tx.notification.create({
                    data: {
                        userId: row.userId,
                        type: `${kind}_RATING_REMINDER`,
                        ...noticeRow({ key: kind === "TASK" ? "notice_task_rating_reminder" : "notice_obligation_rating_reminder", params: { title: work.title } }),
                        relatedId: row.taskId ?? row.obligationId,
                    },
                })
                sent++
            })
        }
        return sent
    }

    /**
     * How many are waiting for this person's rating: tasks and obligations
     * awaiting it, in their company, that they may rate and aren't on.
     */
    static async waitingFor(user: Actor & { id: string }): Promise<{ tasks: number; obligations: number }> {
        return { tasks: (await this.toRate(user, "TASK")).length, obligations: (await this.toRate(user, "OBLIGATION")).length }
    }

    /** When the one that has waited longest for it was handed in (§7.73); null where one of them has no such date. */
    static async longestWaiting(user: Actor & { id: string }, kind: WorkKind): Promise<Date | null> {
        const dates = (await this.toRate(user, kind)).map(w => w.handedInAt)
        if (dates.length === 0 || dates.some(d => d === null)) return null
        return dates.reduce((a, b) => a! < b! ? a : b)
    }

    /** The work of a kind that is, with when it was handed in. */
    private static async toRate(user: Actor & { id: string }, kind: WorkKind): Promise<{ handedInAt: Date | null }[]> {
        const permission = PERMISSION[kind]
        if (!grantFor(user, permission)) return []
        const where = {
            status: "AWAITING_RATING",
            ...(user.role !== "SUPER_ADMIN" && { companyId: user.companyId ?? "-" }),
            assignees: { none: { id: user.id } },
        }
        const select = { companyId: true, handedInAt: true, assignees: { select: { id: true, teamLeaderId: true } } } as const
        // Nor a task they were moved off: they're rated on it too.
        const rows = kind === "TASK"
            ? (await prisma.task.findMany({ where: { ...where, formerAssignees: { none: { id: user.id } } } as Prisma.TaskWhereInput, select: { ...select, formerAssignees: select.assignees } })).map(w => withTakenOff(w)!)
            : await prisma.obligation.findMany({ where: where as Prisma.ObligationWhereInput, select })
        // Each person on it within their reach, the team's or the company's.
        return rows.filter(w => mayRate(user, permission, w))
    }

    /**
     * A piece of work's ratings as this person may see them, for its page:
     * whether they may rate it now, it awaiting its rating; and the ratings,
     * all of them if they may rate it, their own otherwise, with the tags
     * and the note as the company shows them, and who rated and when.
     */
    static async pageFor(kind: WorkKind, id: string, viewer: Actor & { id: string }): Promise<RatingPage | null> {
        const select = { companyId: true, status: true, completedUnratedAt: true, assignees: { select: { id: true, teamLeaderId: true } }, company: { select: { ratingDetailsShown: true } } } as const
        const work = kind === "TASK"
            ? withTakenOff(await prisma.task.findUnique({ where: { id }, select: { ...select, formerAssignees: select.assignees } }))
            : await prisma.obligation.findUnique({ where: { id }, select })
        if (!work) return null
        const where = kind === "TASK" ? { taskId: id } : { obligationId: id }
        // Whoever may rate it sees everyone's, rated or not yet.
        const may = mayRate(viewer, PERMISSION[kind], work)
        const unrated = completedUnrated(work)
        const waiting = may && work.status === "AWAITING_RATING"
        const rateNow = waiting || (may && unrated)
        const rows = await prisma.workRating.findMany({
            where,
            select: { userId: true, points: true, tags: true, note: true, excluded: true, createdAt: true, ratedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
            orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
        })
        const detailsShown = work.company?.ratingDetailsShown ?? true
        const ratings = rows.flatMap(r => {
            const shown = ratingShown(r, { viewerId: viewer.id, mayRate: may, detailsShown })
            return shown ? [{ userId: shown.userId, points: shown.points, tags: shown.tags, note: shown.note, ...(shown.excluded && { excluded: true }), createdAt: shown.createdAt.toISOString(), ratedBy: shown.ratedBy }] : []
        })
        return {
            mayRate: rateNow, ratings,
            ...(unrated && { unrated: true, ownUnrated: work.assignees.some(a => a.id === viewer.id) }),
        }
    }

    /**
     * Someone's ratings in this month, by their company's day: the points they
     * add up to, how many, and the last few, each with its work's title.
     */
    static async monthFor(userId: string, timeZone = DEFAULT_TIME_ZONE, now = new Date(), last = 5) {
        const { year, month } = calendarParts(now, timeZone)
        // A day either side, so the month's edges in the company's zone are inside it; then by the company's day.
        const from = new Date(Date.UTC(year, month - 1, 1) - 86_400_000)
        const to = new Date(Date.UTC(year, month, 1) + 86_400_000)
        const rows = await prisma.workRating.findMany({
            // Excluded from rating (§7.57) isn't in their month: neither its 0 nor its count.
            where: { userId, excluded: false, ...workCompletedIn({ gte: from, lt: to }) },
            select: { points: true, createdAt: true, workCompletedAt: true, taskId: true, obligationId: true, task: { select: { title: true } }, obligation: { select: { title: true } } },
        })
        const month0 = monthOfRatings(rows.map(r => ({ points: r.points, createdAt: r.workCompletedAt ?? r.createdAt, title: r.task?.title ?? r.obligation?.title ?? "", taskId: r.taskId, obligationId: r.obligationId })), year, month, timeZone)
        return { year, month, points: month0.points, count: month0.count, recent: month0.recent.slice(0, last) }
    }

    /**
     * Taking a piece of rated work's ratings back, as a revert or a deletion
     * does: each person's points taken off theirs, the ratings and any Rate
     * later gone. Inside the caller's transaction.
     */
    static async takeBack(tx: Prisma.TransactionClient, kind: WorkKind, id: string): Promise<void> {
        // Held first, as rating holds it: a rating being given meanwhile is
        // finished before its points are read, so they're taken back too, not
        // left behind on work that's deleted or reverted (review on PR 457).
        await heldWork(tx, kind, id)
        const where = kind === "TASK" ? { taskId: id } : { obligationId: id }
        const ratings = await tx.workRating.findMany({ where, select: { userId: true, points: true } })
        for (const r of ratings) {
            await tx.user.update({ where: { id: r.userId }, data: { totalDifficultyPoints: { decrement: r.points } } })
        }
        await tx.workRating.deleteMany({ where })
        await tx.ratingLater.deleteMany({ where })
    }
}
