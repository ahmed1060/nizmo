/**
 * A comment on an obligation (LATER_CHANGES_PLAN.md §7.33, 33d-1): words,
 * trimmed, of 1 to this many characters. Kept here, apart from the service,
 * so the page can read it too.
 */
export const OBLIGATION_COMMENT_MAX = 1000

/** How much of a comment its notice carries. */
export const COMMENT_NOTICE_CHARS = 80

/** The words as they're saved, or null when there are none or too many. */
export function commentTextOf(raw: unknown): string | null {
    const text = typeof raw === "string" ? raw.trim() : ""
    return text && text.length <= OBLIGATION_COMMENT_MAX ? text : null
}

/** The start of a comment, for its notice: whole, or cut with an ellipsis. */
export function commentSnippet(text: string): string {
    const chars = Array.from(text)
    return chars.length <= COMMENT_NOTICE_CHARS ? text : chars.slice(0, COMMENT_NOTICE_CHARS - 1).join("").trimEnd() + "…"
}
