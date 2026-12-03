/**
 * The sentence a route refused with, as the route wrote it, for a screen that
 * turns it into its own words (LATER_CHANGES_PLAN.md §7.29, step 2). On an
 * Arabic page `error` is the Arabic and `english` keeps what the route wrote
 * (lib/api-utils.ts, inPageLanguage); otherwise `error` is it. Takes the
 * answer's body, or a sentence already read out of one.
 */
export function sentenceOf(answer: unknown): string | undefined {
    if (typeof answer === "string") return answer
    if (!answer || typeof answer !== "object") return undefined
    const { english, error } = answer as { english?: unknown; error?: unknown }
    return typeof english === "string" ? english : typeof error === "string" ? error : undefined
}
