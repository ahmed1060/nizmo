'use client'

import type { ReactNode } from 'react'
import type { StatusTone } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { changeArrow, describeEntry, type DetailLine } from '@/lib/audit-details'

/** Shown before the rest of an entry's details, which wait behind Show more. */
const SHOWN = 3
/** Longer, as a stack trace or a note, waits behind Show more too. */
const SHORT = 120

/** What was done, in its meaning's colour: a deletion a problem, a creation good. */
export const toneOfAct = (action: string): StatusTone => action.includes('DELETE') ? 'problem' : action.includes('CREATE') ? 'good' : 'neutral'

/**
 * What an audit entry says, in the reader's words (lib/audit-details.ts); the
 * stored details aren't changed. The Super Admin's log and a company's own
 * both draw it.
 */
export function EntryDetails({ entry }: { entry: { details: unknown; before?: unknown; after?: unknown } }) {
    const { t, locale } = useLanguage()
    const lines = (items: DetailLine[]): ReactNode => (
        <ul className="ui-report">
            {items.map((line, i) => (
                <li key={i}>
                    {line.label && <span className="ui-hint">{line.label}{line.lines ? '' : ': '}</span>}
                    {/* A change's two sides each in its own direction, whatever their script (PR 233). */}
                    {line.change
                        ? <span className="ui-report-value"><bdi>{line.change.before}</bdi>{changeArrow(locale)}<bdi>{line.change.after}</bdi></span>
                        : line.value !== undefined && <span className="ui-report-value">{line.value}</span>}
                    {line.lines && lines(line.lines)}
                </li>
            ))}
        </ul>
    )
    const all = describeEntry(entry, { t, locale })
    if (all.length === 0) return null
    // The first few short ones, in the order they're kept; Postgres keeps
    // shorter names first, so an error's stack trace came before its
    // message (found in the browser). A long line or a field's own
    // fields waits behind Show more with the rest.
    const short = (line: DetailLine) => !line.lines && (line.value ?? '').length <= SHORT && !(line.value ?? '').includes('\n')
    const shown = all.filter(short).slice(0, SHOWN)
    // Behind it, the shorter first: an error's message before its stack trace (found in the browser).
    const size = (line: DetailLine) => line.value?.length ?? 0
    const rest = all.filter(line => !shown.includes(line)).sort((a, b) => size(a) - size(b))
    // A block of its own, the card's full width on a phone.
    return (
        <div className="ui-report-block">
            {shown.length > 0 && lines(shown)}
            {rest.length > 0 && (
                <details className="ui-more">
                    <summary>{t('audit_more').replace('{n}', rest.length.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))}</summary>
                    {lines(rest)}
                </details>
            )}
        </div>
    )
}
