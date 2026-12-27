import type { Prisma } from "@prisma/client"

/**
 * When a task or an obligation was completed (LATER_CHANGES_PLAN.md §7.73):
 * as it was approved without a rating, or by its rating. One completed before
 * either was kept has no day, so it's in no period. No database here: the
 * lists, their APIs and the company reports ask the same.
 */

type Period = { gte: Date; lt: Date }

/** Legacy ratings completed the work at the moment the rating was given. */
export function workCompletedIn(period: Period): Prisma.WorkRatingWhereInput {
    return { OR: [{ workCompletedAt: period }, { workCompletedAt: null, createdAt: period }] }
}

const completedIn = (period: Period) => ({
    OR: [{ completedUnratedAt: period }, { completedUnratedAt: null, ratings: { some: workCompletedIn(period) } }],
})

export function tasksCompletedIn(period: Period): Prisma.TaskWhereInput {
    return { status: "COMPLETED", ...completedIn(period) }
}

/** One archived since is still completed. */
export function obligationsCompletedIn(period: Period): Prisma.ObligationWhereInput {
    return { status: { in: ["COMPLETED", "ARCHIVED"] }, ...completedIn(period) }
}
