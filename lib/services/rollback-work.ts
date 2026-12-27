import type { Prisma } from "@prisma/client"
import { countsAsHandIn, handInHistory, latestHandIns } from "@/lib/assignee-hand-ins"
import { changesOf } from "@/lib/audit-changes"
import { nameInArabic, personName } from "@/lib/names"
import type { NoticeKey } from "@/lib/notice"
import { APPROVED_STATUSES, holdsTypedPoints } from "@/lib/rating"
import type { RollbackClosed, RollbackWill } from "@/lib/rollback"
import { AuditLogService } from "./audit-log.service"
import { closed, detailsOf, itemsOf, latestOf, type Db, type Entry, type RolledBackBy, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back the review or the rating of a task or an obligation
 * (LATER_CHANGES_PLAN.md §7.66): it waits again for the one it had, as it was
 * handed in. Returning the work (tasks.revert) is another thing: that sends it
 * back to its people to be done again.
 */

const PERSON = { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } as const
const WORK = {
    id: true, companyId: true, title: true, status: true, difficulty: true, ratingDue: true, completedUnratedAt: true, assigneeHandIns: true, updatedAt: true,
    assignees: PERSON, ratings: { select: { userId: true, workCompletedAt: true } },
} as const
const TASK = {
    ...WORK, paymentStatus: true, totalCost: true, memberCosts: true, memberPaymentStatus: true, formerParts: true,
    nestedFinishedAt: true, nestedUnder: { select: { nestedFinishedAt: true } }, formerAssignees: { select: { id: true } },
} as const
type Task = Prisma.TaskGetPayload<{ select: typeof TASK }>
type Obligation = Prisma.ObligationGetPayload<{ select: typeof WORK }>
/** What both have: a task is read with more. */
type Work = Obligation

/** A review's decision: from handed in, to what it was given. */
type Review = { approved: boolean; to: string }

/** What a review's entry decided, or null for one that isn't the review of work handed in. */
export function reviewOf(entry: Pick<Entry, "action" | "details">): Review | null {
    const details = detailsOf(entry)
    if (entry.action === "REVIEW_TASK") {
        const to = details.newStatus
        return details.oldStatus === "PENDING_CONFIRMATION" && typeof to === "string" ? { approved: to !== "REJECTED", to } : null
    }
    // An obligation's review is a change to it, one among others: only a
    // decision and nothing else. Sent back before its deadline, it's in
    // progress again and there's no decision left on it to undo.
    const { status } = details
    if (entry.action !== "UPDATE_OBLIGATION" || Object.keys(details).some(key => key !== "status" && key !== "rejectionReason") || !status || typeof status !== "object") return null
    const { from, to } = status as { from?: unknown; to?: unknown }
    if (from !== "PENDING_CONFIRMATION" || typeof to !== "string") return null
    if (to === "REJECTED") return { approved: false, to }
    return (APPROVED_STATUSES as readonly string[]).includes(to) ? { approved: true, to } : null
}

/**
 * The hand-ins as they were before a rejection asked for them again: without
 * the requests it added, one for each person, at the end. Null where that isn't
 * how they end: someone was added or taken off, or handed in again.
 */
export function beforeAskedAgain(saved: unknown, assigneeIds: readonly string[]) {
    const history = handInHistory(saved)
    const asked = history.slice(history.length - assigneeIds.length)
    const same = asked.length === assigneeIds.length && asked.every(e => e.submittedAt === null && !e.carried && !e.resubmission)
        && new Set(asked.map(e => e.assigneeId)).size === assigneeIds.length && asked.every(e => assigneeIds.includes(e.assigneeId))
    return same ? history.slice(0, history.length - assigneeIds.length) : null
}

const finished = (task: Task) => !!(task.nestedUnder ? task.nestedUnder.nestedFinishedAt : task.nestedFinishedAt)

/** Why a review can't be undone, but for its task's costs, or null where it can. */
export function reviewClosed(review: Review, work: Pick<Work, "status" | "assigneeHandIns"> & { assignees: { id: string }[]; ratings: unknown[] }): RollbackClosed | null {
    if (!review.approved) return work.status === "REJECTED" && beforeAskedAgain(work.assigneeHandIns, work.assignees.map(a => a.id)) ? null : "CHANGED"
    if (!(APPROVED_STATUSES as readonly string[]).includes(work.status)) return "CHANGED"
    return work.ratings.length > 0 ? "RATED" : null
}

/** Why a rating can't be undone, or null where it can: it's still completed by it. */
export function ratingClosed(work: Pick<Work, "status" | "completedUnratedAt" | "ratings">): RollbackClosed | null {
    if (work.ratings.length === 0 || work.completedUnratedAt) return "CHANGED"
    // Archived once completed, it stays so only where it was completed before it was rated.
    return work.status === "COMPLETED" || (work.status === "ARCHIVED" && !!work.ratings[0].workCompletedAt) ? null : "CHANGED"
}

/** The acts that put someone on work, as their entries say who. */
const GIVEN = ["UPDATE_TASK_DETAILS", "TRANSFER_TASK", "UPDATE_OBLIGATION"]
const givenTo = (entry: Entry): unknown[] => {
    const { assigneeIds, newAssigneeIds, assigneesAdded } = detailsOf(entry)
    return [assigneeIds, newAssigneeIds, assigneesAdded].flatMap(ids => Array.isArray(ids) ? ids : [])
}

/**
 * The approvals after which the work was given to someone who never handed it
 * in: undone, it would wait for a review of what they haven't done (Codex on
 * PR 598). Work approved with no hand-in of its own, as before each person had
 * one, isn't held by that alone.
 */
async function givenSince(db: Db, entries: Entry[], works: Map<string, Work>): Promise<Set<string>> {
    const owing = new Map([...works].map(([id, work]) => {
        const handIns = latestHandIns(work.assigneeHandIns)
        return [id, work.assignees.map(a => a.id).filter(person => !countsAsHandIn(handIns.get(person)))] as const
    }).filter(([, people]) => people.length > 0))
    const those = entries.filter(e => reviewOf(e)?.approved && owing.has(e.entityId))
    if (those.length === 0) return new Set()
    const acts = await db.auditLog.findMany({
        where: { entityId: { in: itemsOf(those) }, action: { in: ["REVIEW_TASK", ...GIVEN] } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, entityId: true, details: true },
    })
    return new Set(those.filter(entry => {
        const since = acts.slice(acts.findIndex(a => a.id === entry.id) + 1).filter(a => a.entityId === entry.entityId)
        return since.some(a => givenTo(a).some(person => owing.get(entry.entityId)?.includes(person as string)))
    }).map(e => e.id))
}

const shown = (work: Work, will: RollbackWill) => {
    const nameAr = work.assignees.map(a => nameInArabic(a))
    return {
        seenAt: work.updatedAt.toISOString(), will, purpose: work.title,
        name: work.assignees.map(a => personName(a, "en")).join(", ") || null,
        nameAr: nameAr.some(Boolean) ? work.assignees.map(a => personName(a, "ar")).join("، ") : null,
    }
}

const isReview = (entry: Entry) => !!reviewOf(entry)
/** An obligation's status changed, whatever else was with it, or it was returned: an earlier review isn't its latest any more (Codex on PR 598). */
const movedOn = (entry: Entry) => entry.action === "REVERT_OBLIGATION" || "status" in detailsOf(entry)

/** What's left out of a review's own entry: whether its task's costs were paid, or the tasks it's with are finished. */
async function taskClosed(db: Db, review: Review, task: Task): Promise<RollbackClosed | null> {
    const why = reviewClosed(review, task)
    if (why) return why
    if (finished(task)) return "GROUP_FINISHED"
    if (!review.approved) return null
    const { TaskService } = await import("./task.service")
    if ((await TaskService.approvalUndone(db as Prisma.TransactionClient, task)).paid) return "COSTS_PAID"
    return task.status === review.to ? null : "CHANGED"
}

export const TASKS: RollbackKind<Task> = {
    actions: ["REVIEW_TASK", "RATE_TASK"],
    offered: entry => entry.action === "RATE_TASK" || isReview(entry),
    async read(db, entries) {
        const [rows, reviews, ratings] = await Promise.all([
            db.task.findMany({ where: { id: { in: itemsOf(entries) } }, select: TASK }),
            latestOf(db, itemsOf(entries, "REVIEW_TASK"), ["REVIEW_TASK"]),
            latestOf(db, itemsOf(entries, "RATE_TASK"), ["RATE_TASK"]),
        ])
        const byId = new Map(rows.map(t => [t.id, t])), given = await givenSince(db, entries, byId)
        const reasons = new Map<string, RollbackClosed | null>()
        for (const entry of entries) {
            const task = byId.get(entry.entityId), review = reviewOf(entry)
            if (!task) continue
            const latest = (review ? reviews : ratings).get(task.id) === entry.id
            reasons.set(entry.id, !latest || given.has(entry.id) ? "CHANGED" : review ? await taskClosed(db, review, task) : ratingClosed(task))
        }
        return entry => {
            const row = byId.get(entry.entityId), review = reviewOf(entry)
            if (!row) return closed("GONE")
            return { row, why: reasons.get(entry.id) ?? null, item: shown(row, !review ? "RATE_TASK" : review.approved ? "APPROVE_TASK" : "REJECT_TASK") }
        }
    },
    lock: async (tx, _entry, row) => { await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${row.id} FOR UPDATE` },
    async undo(entry, row, { by, reason, name }) {
        const review = reviewOf(entry)
        if (!review) return unrate("TASK", entry, row, { by, reason, name })
        const { TaskService } = await import("./task.service")
        return unreview(entry, row, { task: review.approved ? (await TaskService.approvalUndone(by.tx, row)).reset : { assigneeHandIns: askedNoMore(row) } }, { by, reason, name })
    },
}

export const OBLIGATIONS: RollbackKind<Obligation> = {
    actions: ["UPDATE_OBLIGATION", "RATE_OBLIGATION"],
    offered: entry => entry.action === "RATE_OBLIGATION" || isReview(entry),
    async read(db, entries) {
        const [rows, reviews, ratings] = await Promise.all([
            db.obligation.findMany({ where: { id: { in: itemsOf(entries) } }, select: WORK }),
            latestOf(db, itemsOf(entries, "UPDATE_OBLIGATION"), ["UPDATE_OBLIGATION", "REVERT_OBLIGATION"], movedOn),
            latestOf(db, itemsOf(entries, "RATE_OBLIGATION"), ["RATE_OBLIGATION"]),
        ])
        const byId = new Map(rows.map(o => [o.id, o])), given = await givenSince(db, entries, byId)
        return entry => {
            const row = byId.get(entry.entityId), review = reviewOf(entry)
            if (!row) return closed("GONE")
            const latest = (review ? reviews : ratings).get(row.id) === entry.id
            const why = !latest || given.has(entry.id) ? "CHANGED" : review ? reviewClosed(review, row) ?? (row.status === review.to ? null : "CHANGED") : ratingClosed(row)
            return { row, why, item: shown(row, !review ? "RATE_OBLIGATION" : review.approved ? "APPROVE_OBLIGATION" : "REJECT_OBLIGATION") }
        }
    },
    lock: async (tx, _entry, row) => { await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${row.id} FOR UPDATE` },
    async undo(entry, row, { by, reason, name }) {
        const review = reviewOf(entry)
        if (!review) return unrate("OBLIGATION", entry, row, { by, reason, name })
        const obligation = review.approved ? { ratingDue: false, completedUnratedAt: null } : { assigneeHandIns: askedNoMore(row), rejectionReason: null, rejectedAt: null, rejectedById: null }
        return unreview(entry, row, { obligation }, { by, reason, name })
    },
}

/** Who left its status as it is, as the page says it. */
const updatedBy = (name: string) => `SUPER_ADMIN ${name}`.trim()
const askedNoMore = (work: Work) => beforeAskedAgain(work.assigneeHandIns, work.assignees.map(a => a.id)) as Prisma.InputJsonValue

/** What a review left on the work beside its status, put back. */
type PutBack = { task: Prisma.TaskUncheckedUpdateManyInput } | { obligation: Prisma.ObligationUncheckedUpdateManyInput }

/** A review undone: it's as it was handed in, the points it gave by itself, before ratings came in, taken back, and its people told. */
async function unreview(entry: Entry, work: Work, back: PutBack, { by, reason, name }: RolledBackBy) {
    const kind = "task" in back ? "TASK" : "OBLIGATION"
    const handedIn = { status: "PENDING_CONFIRMATION" as const, lastStatusUpdateBy: updatedBy(name) }
    // Its row is held, and its status was read again under that.
    if ("task" in back) await by.tx.task.update({ where: { id: work.id }, data: { ...back.task, ...handedIn } })
    else await by.tx.obligation.update({ where: { id: work.id }, data: { ...back.obligation, ...handedIn } })
    const points = holdsTypedPoints(work.status, work.ratingDue) ? work.difficulty : 0
    if (points > 0) await by.tx.user.updateMany({ where: { id: { in: work.assignees.map(a => a.id) } }, data: { totalDifficultyPoints: { decrement: points } } })
    await AuditLogService.log("ROLL_BACK", kind, work.id, {
        ...by, ...changesOf({ status: work.status }, { status: "PENDING_CONFIRMATION" }),
        details: { companyId: work.companyId, title: work.title, ...(points > 0 && { pointsDeducted: points }), rolledBack: entry.action, reason },
    })
    await tell(by.tx, kind, work, work.assignees.map(a => a.id), "notice_work_review_rolled_back")
}

/** A rating undone: its points taken back, and it waits to be rated again, or stays completed where rating it is optional. */
async function unrate(kind: "TASK" | "OBLIGATION", entry: Entry, work: Work, { by, reason, name }: RolledBackBy) {
    const { RatingService } = await import("./rating.service")
    const people = work.ratings.map(r => r.userId), completedAt = work.ratings[0].workCompletedAt
    await RatingService.takeBack(by.tx, kind, work.id)
    const data = { ...(completedAt ? { completedUnratedAt: completedAt } : { status: "AWAITING_RATING" as const }), lastStatusUpdateBy: updatedBy(name) }
    if (kind === "TASK") await by.tx.task.update({ where: { id: work.id }, data })
    else await by.tx.obligation.update({ where: { id: work.id }, data })
    await AuditLogService.log("ROLL_BACK", kind, work.id, {
        ...by, ...(completedAt ? {} : changesOf({ status: work.status }, { status: "AWAITING_RATING" })),
        // Each person's points, as the rating's own entry has them: nothing else keeps them now.
        details: { companyId: work.companyId, title: work.title, ratings: detailsOf(entry).ratings, rolledBack: entry.action, reason },
    })
    await tell(by.tx, kind, work, people, "notice_work_rating_rolled_back")
}

async function tell(tx: Prisma.TransactionClient, kind: "TASK" | "OBLIGATION", work: Work, people: string[], key: NoticeKey) {
    const { NotificationService } = await import("./notification.service")
    await NotificationService.notifyMany(people, `${kind}_ROLLED_BACK`, { key, params: { title: work.title } }, work.id, tx)
}
