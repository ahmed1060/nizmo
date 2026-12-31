import type { Prisma } from "@prisma/client"

/**
 * What counts as completed, and what still waits for its rating
 * (UI_PLAN.md §4.9; LATER_CHANGES_PLAN.md §7.36, §7.73). Work completed
 * without a rating while its company let it, and still unrated once the
 * company asks for ratings again, waits for its rating like the rest; in a
 * company that lets work complete without one, it's completed. No database
 * here: the lists, their APIs, Home and the company reports ask the same, so
 * no two numbers can disagree. `shownStatus` (lib/rating.ts) is the same rule
 * for one row.
 */

type Period = { gte: Date; lt: Date }

const unrated = { completedUnratedAt: { not: null } } as const

export const TASKS_COMPLETED: Prisma.TaskWhereInput = {
    status: "COMPLETED",
    OR: [{ completedUnratedAt: null }, { companyId: { not: null }, company: { taskRatingOptional: true } }],
}
/** Completed in the database, and shown as awaiting its rating. */
export const TASKS_LEFT_UNRATED: Prisma.TaskWhereInput = {
    status: "COMPLETED", ...unrated, NOT: { companyId: { not: null }, company: { taskRatingOptional: true } },
}
export const TASKS_AWAITING_RATING: Prisma.TaskWhereInput = { OR: [{ status: "AWAITING_RATING" }, TASKS_LEFT_UNRATED] }

/** How many tasks have each status, by the status they show: `leftUnrated` of the completed ones await their rating. */
export function countsAsShown(counts: { status: string; _count: number }[], leftUnrated: number): { status: string; _count: number }[] {
    const of = (status: string) => counts.find(c => c.status === status)?._count ?? 0
    return [
        ...counts.filter(c => c.status !== "COMPLETED" && c.status !== "AWAITING_RATING"),
        { status: "AWAITING_RATING", _count: of("AWAITING_RATING") + leftUnrated },
        { status: "COMPLETED", _count: Math.max(0, of("COMPLETED") - leftUnrated) },
    ]
}

/** One archived since is still completed, or still unrated. */
const OBLIGATION_DONE = { status: { in: ["COMPLETED", "ARCHIVED"] } }
export const OBLIGATIONS_COMPLETED: Prisma.ObligationWhereInput = {
    ...OBLIGATION_DONE,
    OR: [{ completedUnratedAt: null }, { companyId: { not: null }, company: { obligationRatingOptional: true } }],
}
export const OBLIGATIONS_AWAITING_RATING: Prisma.ObligationWhereInput = {
    OR: [{ status: "AWAITING_RATING" }, { ...OBLIGATION_DONE, ...unrated, NOT: { companyId: { not: null }, company: { obligationRatingOptional: true } } }],
}

/** Legacy ratings completed the work at the moment the rating was given. */
export function workCompletedIn(period: Period): Prisma.WorkRatingWhereInput {
    return { OR: [{ workCompletedAt: period }, { workCompletedAt: null, createdAt: period }] }
}

/**
 * When it was completed: as it was approved without a rating, or by its
 * rating. One completed before either was kept has no day, so it's in no period.
 */
const completedIn = (period: Period) => ({
    OR: [{ completedUnratedAt: period }, { completedUnratedAt: null, ratings: { some: workCompletedIn(period) } }],
})

export function tasksCompletedIn(period: Period): Prisma.TaskWhereInput {
    return { AND: [TASKS_COMPLETED, completedIn(period)] }
}

export function obligationsCompletedIn(period: Period): Prisma.ObligationWhereInput {
    return { AND: [OBLIGATIONS_COMPLETED, completedIn(period)] }
}
