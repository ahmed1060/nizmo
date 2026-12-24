import { grantFor, type Actor } from "@/lib/permissions/can"

/**
 * Links to the Tasks and Obligations lists showing the work a number counted.
 * Home's numbers and what's counted for them in lib/services use the same.
 */

/**
 * A link to the Tasks list showing the tasks a number counted.
 *
 * A Team Leader's numbers on the dashboard are their team's, their own tasks
 * among them, but the Tasks page opens on their own tasks alone. So their
 * links ask for the team's view, which is the same tasks the number counted.
 * Anyone else's list is already what their numbers count.
 *
 * Someone's own dashboard counts their own tasks, whatever else they may
 * see, so its links ask for their own (`mine`, review on PR 458).
 */
export function tasksListHref({ status, teamOnly, mine = false }: { status?: string; teamOnly: boolean; mine?: boolean }): string {
    const params = new URLSearchParams()
    if (mine) params.set('view', 'my')
    else if (teamOnly) params.set('view', 'team')
    if (status) params.set('status', status)
    const query = params.toString()
    return query ? `/dashboard/tasks?${query}` : '/dashboard/tasks'
}

/**
 * A link to the Obligations list with a status. Seen for a team, the list
 * opens on one's own, never what waits for one's decision: the team's tab
 * (review on PR 457).
 */
export function obligationsListHref(viewer: Actor, status: string): string {
    return `/dashboard/obligations?${grantFor(viewer, "obligations.view") === "TEAM" ? "view=active&" : ""}status=${status}`
}
