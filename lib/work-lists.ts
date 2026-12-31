import { grantFor, type Actor } from "@/lib/permissions/can"

/**
 * Links to the Tasks and Obligations lists showing the work a number counted.
 * Home's numbers and what's counted for them in lib/services use the same.
 */

/** The two lists' filter for what waits for the viewer's own decision, in their address. */
export const TO_DECIDE = "toDecide"

/**
 * A link to the Tasks list showing the tasks a number counted.
 *
 * A Team Leader's numbers on the dashboard are their team's, their own tasks
 * among them, but the Tasks page opens on their own tasks alone. So their
 * links ask for the team's view, which is the same tasks the number counted.
 * Anyone else's list is already what their numbers count.
 *
 * Someone's own dashboard counts their own tasks, whatever else they may
 * see, so its links ask for `mine`'s own (review on PR 458): their own view,
 * or, for whoever sees the company's, whose list has no such view, its
 * employee filter, which it shows and lets them clear (review on PR 608).
 *
 * `completed` is the period its tasks were completed in, and `due` the one
 * they were due in (§7.73). `toDecide` leaves only those that wait for the
 * viewer's own decision (lib/to-decide.ts).
 */
export function tasksListHref({ status, teamOnly, mine, completed, due, toDecide }: { status?: string; teamOnly: boolean; mine?: Actor | null; completed?: string; due?: string; toDecide?: boolean }): string {
    const params = new URLSearchParams()
    if (mine) {
        const scope = grantFor(mine, "tasks.view")
        if (scope !== null && scope !== "TEAM" && mine.id) params.set("employeeId", mine.id)
        else params.set('view', 'my')
    } else if (teamOnly) params.set('view', 'team')
    if (status) params.set('status', status)
    if (completed) params.set('completed', completed)
    if (due) params.set('due', due)
    if (toDecide) params.set(TO_DECIDE, '1')
    const query = params.toString()
    return query ? `/dashboard/tasks?${query}` : '/dashboard/tasks'
}

/**
 * A link to the Obligations list with a status. Seen for a team, the list
 * opens on one's own, never what waits for one's decision: the team's tab
 * (review on PR 457).
 *
 * `mine` is one's own (§7.74): where the list opens, but for whoever sees the
 * company's, whose list has no tab for them and is narrowed to them instead.
 */
export function obligationsListHref(viewer: Actor, status?: string, { mine = false, completed, due, toDecide }: { mine?: boolean; completed?: string; due?: string; toDecide?: boolean } = {}): string {
    const scope = grantFor(viewer, "obligations.view")
    const params = new URLSearchParams()
    if (mine) { if (scope !== null && scope !== "TEAM" && viewer.id) params.set("employeeId", viewer.id) }
    else if (scope === "TEAM") params.set("view", "active")
    if (status) params.set("status", status)
    if (completed) params.set("completed", completed)
    if (due) params.set("due", due)
    if (toDecide) params.set(TO_DECIDE, "1")
    const query = params.toString()
    return query ? `/dashboard/obligations?${query}` : "/dashboard/obligations"
}
