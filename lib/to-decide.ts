import type { Prisma } from "@prisma/client"
import { OBLIGATIONS_AWAITING_RATING, TASKS_AWAITING_RATING } from "@/lib/completed-work"
import { grantFor, type Actor } from "@/lib/permissions/can"
import { and, assignedToReportsWhere, assignedToTeamWhere } from "@/lib/team-scope"

/**
 * The tasks and obligations that wait for someone's own decision
 * (LATER_CHANGES_PLAN.md §7.74): what Home's numbers count, and what the
 * Tasks and Obligations lists show with their Waiting for your decision
 * filter, asked alike, so the list a number opens has what it counted. Without
 * it the lists have the viewer's own work too, which they may not decide. No
 * database here: whoever asks brings it.
 *
 * `self` is the viewer as they are, where `viewer` is counted for their team
 * alone: who may not decide their own still may not.
 */

type Decider = Actor & { id: string }
const NOTHING = { id: { in: [] as string[] } }

/**
 * Tasks handed in that they may review, as the review itself decides:
 * company-wide, everyone's but their own and those they were taken off; for a
 * team, the team's, their own among it. Null for someone who reviews none.
 */
export function tasksToReview(viewer: Decider, self: Decider = viewer): Prisma.TaskWhereInput | null {
    const scope = grantFor(viewer, "tasks.review")
    if (!scope) return null
    const where: Prisma.TaskWhereInput = { status: "PENDING_CONFIRMATION" }
    const me = { some: { id: viewer.id } }
    if (scope === "TEAM") and(where, assignedToTeamWhere(viewer.id))
    if (grantFor(self, "tasks.review") === "COMPANY") and(where, { NOT: { OR: [{ assignees: me }, { formerAssignees: me }] } })
    return where
}

/** Obligations handed in that they may approve: for the company, all but their own; for a team, the team's, as its tab lists them. */
export function obligationsToApprove(viewer: Decider, self: Decider = viewer): Prisma.ObligationWhereInput | null {
    const scope = grantFor(viewer, "obligations.approve")
    if (!scope) return null
    const where: Prisma.ObligationWhereInput = { status: "PENDING_CONFIRMATION" }
    if (scope === "TEAM") and(where, assignedToReportsWhere(viewer.id))
    if (grantFor(self, "obligations.approve") !== "TEAM") and(where, { NOT: { assignees: { some: { id: viewer.id } } } })
    return where
}

/** Whoever's on work awaiting its rating (lib/completed-work.ts) by them: never theirs, and for a team, only where everyone on it is on the team (mayRate, lib/rating.ts). */
function toRate(viewer: Decider, permission: "tasks.rate" | "obligations.rate") {
    const scope = grantFor(viewer, permission)
    if (!scope) return null
    return { none: { id: viewer.id }, ...(scope === "TEAM" ? { every: { teamLeaderId: viewer.id } } : {}) }
}

/** Those they were taken off are rated with the rest, so they count as on it. */
export function tasksToRate(viewer: Decider): Prisma.TaskWhereInput | null {
    const rate = toRate(viewer, "tasks.rate")
    // Nobody on it is nobody to rate.
    return rate && { AND: [TASKS_AWAITING_RATING], assignees: rate, formerAssignees: rate, OR: [{ assignees: { some: {} } }, { formerAssignees: { some: {} } }] }
}

export function obligationsToRate(viewer: Decider): Prisma.ObligationWhereInput | null {
    const rate = toRate(viewer, "obligations.rate")
    return rate && { ...OBLIGATIONS_AWAITING_RATING, assignees: { ...rate, some: {} } }
}

/** The lists' filter: what waits for their review and for their rating; nothing, for someone who decides neither. */
export function tasksToDecide(viewer: Decider, self: Decider = viewer): Prisma.TaskWhereInput {
    const either = [tasksToReview(viewer, self), tasksToRate(viewer)].filter(w => w !== null)
    return either.length ? { OR: either } : NOTHING
}

export function obligationsToDecide(viewer: Decider, self: Decider = viewer): Prisma.ObligationWhereInput {
    const either = [obligationsToApprove(viewer, self), obligationsToRate(viewer)].filter(w => w !== null)
    return either.length ? { OR: either } : NOTHING
}
