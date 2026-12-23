/**
 * Rolling back an act from its own entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66), as the page and the server both read it.
 */

/** The acts that can be rolled back. Any other has no button. */
export const ROLLBACK_ACTIONS = ["APPROVE_EXPENSE", "REJECT_EXPENSE", "APPROVE_CLIENT_EXPENSE"] as const
export type RollbackAction = typeof ROLLBACK_ACTIONS[number]
export const isRollbackAction = (action: string): action is RollbackAction => (ROLLBACK_ACTIONS as readonly string[]).includes(action)

/**
 * Why one of those can't be, as its item stands: it's gone; it was paid back;
 * it's on a payslip or in a final settlement; it's on a statement the client
 * has; or it isn't as the act left it.
 */
export type RollbackClosed = "GONE" | "PAID" | "PAYSLIP" | "SETTLEMENT" | "ISSUED" | "CHANGED"

/** An entry's rollback: it can be done, it can't and why, or it was, when and by whom. */
export type RollbackState = { state: "open" } | { state: "closed"; why: RollbackClosed } | { state: "done"; at: string; by: string | null }

/** What the dialog says it's about, and the item's last change, which rolling back sends. */
export type RollbackItem = {
    seenAt: string
    purpose: string
    /** What it comes to: a client expense's with its fee. */
    amount: string
    date: string
    /** Whose it is, or the client it's for. */
    name: string
    nameAr: string | null
}

/** The longest reason. */
export const ROLLBACK_REASON_MAX = 300

/** The reason as it's kept, or null where there's none or it's too long. */
export function rollbackReasonOf(raw: unknown): string | null {
    const reason = typeof raw === "string" ? raw.trim() : ""
    return reason && reason.length <= ROLLBACK_REASON_MAX ? reason : null
}
