import { sessionHasModule } from "@/lib/features/require"
import { can, type Actor } from "@/lib/permissions/can"

export type TaskRequestViewer = Actor & { featureAccess?: unknown }

/** What scoping a request reads: its company, and who asked with their team leader. */
export type TaskRequestTarget = { companyId: string; requesterId: string; requester: { teamLeaderId: string | null } }

export function taskRequestScope(row: TaskRequestTarget) {
    return { companyId: row.companyId, userId: row.requesterId, teamLeaderId: row.requester.teamLeaderId }
}

/** Whoever may approve or reject this request. */
export function mayReviewTaskRequest(viewer: TaskRequestViewer, row: TaskRequestTarget) {
    return sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "task_requests.approve", taskRequestScope(row))
}

/**
 * Whoever may open a request still waiting for review: the one who sent it,
 * or one who may review it, as its page allows (LATER_CHANGES_PLAN.md §7.62).
 */
export function mayOpenWaitingTaskRequest(viewer: TaskRequestViewer, row: TaskRequestTarget) {
    return (viewer.id === row.requesterId && viewer.companyId === row.companyId) || mayReviewTaskRequest(viewer, row)
}
