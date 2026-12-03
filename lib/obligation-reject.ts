/**
 * Rejecting an obligation says why (LATER_CHANGES_PLAN.md §7.33, 33c-2): a
 * reason, trimmed, of 1 to this many characters, as long as an expense's may
 * be. Kept here, apart from the service, so the page can read it too.
 */
export const OBLIGATION_REASON_MAX = 300

/** The reason as it's saved, or null when there's none or it's too long. */
export function rejectionReasonOf(raw: unknown): string | null {
    const text = typeof raw === 'string' ? raw.trim() : ''
    return text && text.length <= OBLIGATION_REASON_MAX ? text : null
}
