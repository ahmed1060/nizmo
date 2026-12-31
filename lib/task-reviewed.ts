/**
 * Whether a task has been reviewed: approved, completed or rejected. Only
 * reviewed work is paid for (TaskService.updatePaymentStatus); the screen
 * offers the payments from the same list, so it never shows one the server
 * refuses. A submission waiting for its review offered them, and each tap
 * failed (review on #6). No imports: the task page reads it.
 */
export const REVIEWED_TASK_STATUSES = ["APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED"] as const

/**
 * Every other status, a task's and an obligation's alike: not finished yet.
 * Work handed in and not reviewed is still its people's to answer for. Once it's reviewed nothing is left for
 * them to do on it, though it may wait to be paid or rated; sent back to
 * work, it's open again.
 */
export const UNREVIEWED_STATUSES = ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"] as const

export function isReviewed(status: string): boolean {
    return (REVIEWED_TASK_STATUSES as readonly string[]).includes(status)
}
