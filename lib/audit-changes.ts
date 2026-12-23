import { redactSecrets } from "./redact"

/** What changed, as it was and as it is, in the audit log's two columns. */
export type AuditChanges = { before?: Record<string, unknown>; after?: Record<string, unknown> }

/** As it's stored: a date as its ISO text, an amount as its digits, anything undefined left out. */
const stored = (fields: Record<string, unknown> | null): Record<string, unknown> | null =>
    fields && redactSecrets(JSON.parse(JSON.stringify(fields)) as Record<string, unknown>)

/**
 * An act's values before and after it (LATER_CHANGES_PLAN.md §7.66), for
 * AuditLogService.log: only the fields that changed, so an entry says what
 * the act did and a rollback puts back that and nothing else. Something added
 * has no before (null) and something deleted no after, so its whole is kept.
 * A field on one side alone is empty on the other.
 */
export function changesOf(before: Record<string, unknown> | null, after: Record<string, unknown> | null): AuditChanges {
    const was = stored(before), is = stored(after)
    if (!was || !is) return { ...(was && { before: was }), ...(is && { after: is }) }
    const changed = [...new Set([...Object.keys(was), ...Object.keys(is)])]
        .filter(field => JSON.stringify(was[field] ?? null) !== JSON.stringify(is[field] ?? null))
    if (changed.length === 0) return {}
    const only = (fields: Record<string, unknown>) => Object.fromEntries(changed.map(field => [field, fields[field] ?? null]))
    return { before: only(was), after: only(is) }
}
