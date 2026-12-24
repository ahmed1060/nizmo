import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { grantFor, type Actor } from "@/lib/permissions/can"
import { sessionHasModule } from "@/lib/features/require"
import { and, assignedToReportsWhere, assignedToTeamWhere } from "@/lib/team-scope"
import { byCountingDeadline, countingDeadline, OVERDUE, overdueWork } from "@/lib/deadline-extension"
import { obligationsListHref, tasksListHref } from "@/lib/work-lists"

export type OverdueItem = { id: string; title: string; due: Date }
/** How many are overdue, the longest overdue of them, and the list that holds them all. */
export type OverdueList = { count: number; oldest: OverdueItem[]; href: string }

type Viewer = Actor & { id: string; role?: string | null; companyId?: string | null; featureAccess?: unknown }

/**
 * The overdue tasks and obligations someone sees (LATER_CHANGES_PLAN.md
 * §7.74): past the date that counts and still being worked on, as the two
 * lists' Overdue filter finds them, and as far as each list reaches: the
 * company's, a Team Leader's team's, or, seeing no one else's, one's own. So
 * a number is always how many the list it opens has.
 *
 * Null for a kind the company's package leaves out, which isn't read.
 * `companyId` is the company the Super Admin looks at.
 */
export async function overdueFor(viewer: Viewer, companyId?: string | null, take = 3, now = new Date()): Promise<{ tasks: OverdueList | null; obligations: OverdueList | null }> {
    const { tasks, obligations } = overdueWheres(viewer, companyId, now)
    const select = { id: true, title: true, deadline: true, extendedTo: true } as const
    const listed = (rows: { id: string; title: string; deadline: Date; extendedTo: Date | null }[], href: string): OverdueList => ({
        count: rows.length, href,
        oldest: byCountingDeadline(rows).slice(0, take).map(r => ({ id: r.id, title: r.title, due: countingDeadline(r) })),
    })

    const [t, o] = await Promise.all([
        tasks && prisma.task.findMany({ where: tasks.where, select }).then(rows => listed(rows, tasks.href)),
        obligations && prisma.obligation.findMany({ where: obligations.where, select }).then(rows => listed(rows, obligations.href)),
    ])
    return { tasks: t, obligations: o }
}

/**
 * How many people that work is with, for the company reports (§7.73): each
 * once, however much of it they have. Shared work is with everyone on it.
 */
export async function overduePeople(viewer: Viewer, now = new Date()): Promise<number> {
    const { tasks, obligations } = overdueWheres(viewer, null, now)
    const on: Prisma.UserWhereInput[] = [
        ...(tasks ? [{ tasks: { some: tasks.where } }] : []),
        ...(obligations ? [{ obligations: { some: obligations.where } }] : []),
    ]
    return on.length ? prisma.user.count({ where: { OR: on } }) : 0
}

/** Which work that is, and the list that holds it; null for a kind the package leaves out. */
function overdueWheres(viewer: Viewer, companyId: string | null | undefined, now: Date) {
    const company = viewer.role === "SUPER_ADMIN" ? companyId : viewer.companyId
    if (!company) return { tasks: null, obligations: null }
    const mine = { assignees: { some: { id: viewer.id } } }
    const tasks = () => {
        const scope = grantFor(viewer, "tasks.view")
        const where: Prisma.TaskWhereInput = { companyId: company }
        if (scope === null) and(where, mine)
        else if (scope === "TEAM") and(where, assignedToTeamWhere(viewer.id))
        and(where, overdueWork(now))
        return { where, href: tasksListHref({ status: OVERDUE, teamOnly: scope === "TEAM" }) }
    }
    const obligations = () => {
        const scope = grantFor(viewer, "obligations.view")
        const where: Prisma.ObligationWhereInput = { companyId: company }
        if (scope === null) and(where, mine)
        // The team's tab, which is their team's and not their own (§7.16).
        else if (scope === "TEAM") and(where, assignedToReportsWhere(viewer.id))
        and(where, overdueWork(now))
        return { where, href: obligationsListHref(viewer, OVERDUE) }
    }
    return {
        tasks: sessionHasModule({ user: viewer }, "TASKS") ? tasks() : null,
        obligations: sessionHasModule({ user: viewer }, "OBLIGATIONS") ? obligations() : null,
    }
}
