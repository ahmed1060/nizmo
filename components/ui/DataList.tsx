'use client'

import type { ReactNode } from 'react'
import { WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { arrivedAs, type Mark } from '@/lib/arrivals'
import { Icon, type PhosphorIcon } from './Icon'
import { cx } from './cx'

/**
 * A list (DESIGN.md §5.4): a table on computers and a card per item on
 * phones, both in one panel, with the pager in its footer. Both views are in
 * the page and the stylesheet shows one, so nothing waits on measuring the
 * screen and the server's page is the one the browser keeps.
 *
 * Each row and card carries `data-key`, its row key, for a page that scrolls
 * to one (`visibleRow`): an id would be on the page twice.
 *
 * The rows someone else just added or changed carry `data-arrived`, and are
 * tinted for a moment (DESIGN.md §8): `arrived` holds their marks, from
 * useArrivals. Its value, `once` or `again`, changes as a row is marked
 * again while marked, so its tint starts again (lib/arrivals.ts, arrivedAs).
 */

/** The row or card for this key that's showing at this width, to scroll to. */
export function visibleRow(key: string): HTMLElement | null {
    const all = document.querySelectorAll<HTMLElement>(`.ui-list [data-key="${CSS.escape(key)}"]`)
    return [...all].find(el => el.offsetParent !== null) ?? null
}

export type Column<T> = {
    key: string
    header: string
    cell: (row: T) => ReactNode
    /** Actions and amounts go at the end. */
    align?: 'start' | 'end'
    /** For an actions column: the header is read out but not shown. */
    hideHeader?: boolean
    /** What its header holds in place of its words, such as the checkbox that selects every row. */
    head?: ReactNode
}

/**
 * How a row stands out: overdue; with a problem to fix, such as a row read
 * from a file with mistakes (DESIGN.md §5.5); or selected, such as the one a
 * notification opened.
 */
export type RowTone = 'overdue' | 'problem' | 'selected'

export function DataList<T>({ caption, columns, rows, rowKey, card, cardsHead, wideRow, tone, arrived, footer, empty }: {
    /** What the list is, for screen readers ("Tasks"). */
    caption: string
    columns: Column<T>[]
    rows: T[]
    rowKey: (row: T) => string
    /** The item as a phone card, usually a ListCard. */
    card: (row: T) => ReactNode
    /** Above the phone cards, where a table's header would be, such as what selects every one. */
    cardsHead?: ReactNode
    /** An item with its own layout across the desktop table. */
    wideRow?: (row: T) => ReactNode
    tone?: (row: T) => RowTone | undefined
    /** The marks of the rows someone else just added or changed, by key (components/useArrivals.ts). */
    arrived?: { get: (key: string) => Mark | undefined }
    /** Usually the Pager. */
    footer?: ReactNode
    /** Shown instead of the list when there are no rows, usually an EmptyState. */
    empty?: ReactNode
}) {
    if (rows.length === 0 && empty) return <div className="ui-panel">{empty}</div>
    return (
        <div className="ui-panel ui-list">
            <div className="ui-table-scroll">
                <table className="ui-table">
                    <caption className="ui-visually-hidden">{caption}</caption>
                    <thead>
                        <tr>
                            {columns.map(c => (
                                <th key={c.key} scope="col" className={c.align === 'end' ? 'ui-end' : undefined}>
                                    {c.head ?? (c.hideHeader ? <span className="ui-visually-hidden">{c.header}</span> : c.header)}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(row => {
                            const wide = wideRow?.(row)
                            return <tr key={rowKey(row)} data-key={rowKey(row)} data-tone={tone?.(row)} data-arrived={arrivedAs(arrived, rowKey(row))}>
                                {wide
                                    ? <td colSpan={columns.length} className="ui-table-wide-row">{wide}</td>
                                    : columns.map(c => <td key={c.key} className={c.align === 'end' ? 'ui-end' : undefined}>{c.cell(row)}</td>)}
                            </tr>
                        })}
                    </tbody>
                </table>
            </div>
            {cardsHead && <div className="ui-cards-head">{cardsHead}</div>}
            <ul className="ui-cards" aria-label={caption}>
                {rows.map(row => <li key={rowKey(row)} data-key={rowKey(row)} data-tone={tone?.(row)} data-arrived={arrivedAs(arrived, rowKey(row))}>{card(row)}</li>)}
            </ul>
            {footer}
        </div>
    )
}

/**
 * The first column: the item's title, and a detail line below it with its
 * icon, or several, each a line with its own, such as an obligation's client
 * and how often it comes round (DESIGN.md §5.4).
 */
export function ItemTitle({ title, detail, detailIcon, details = [] }: { title: ReactNode; detail?: ReactNode; detailIcon?: PhosphorIcon; details?: { icon: PhosphorIcon; text: ReactNode }[] }) {
    return (
        <>
            <div className="ui-item-title">{title}</div>
            {detail && <div className="ui-item-detail">{detailIcon && <Icon icon={detailIcon} size={16} />}{detail}</div>}
            {details.map((d, i) => <div key={i} className="ui-item-detail"><Icon icon={d.icon} size={16} />{d.text}</div>)}
        </>
    )
}

/**
 * A date something is due. Overdue says so in words beside the warning icon,
 * so it never rests on the red alone (DESIGN.md §2.3).
 */
export function DueDate({ children, overdue = false }: { children: ReactNode; overdue?: boolean }) {
    const { t } = useLanguage()
    return (
        <span className="ui-due" data-overdue={overdue || undefined}>
            {overdue && <Icon icon={WarningCircleIcon} size={16} />}
            {children}
            {overdue && <span>{t('ui_overdue')}</span>}
        </span>
    )
}

/** An item as a phone card: title and status, a line per detail, then a footer line. */
export function ListCard({ title, status, note, details = [], foot, className }: {
    title: ReactNode
    status?: ReactNode
    /** What's said under its title, before its details, such as a row's mistakes (DESIGN.md §5.5). */
    note?: ReactNode
    details?: { icon: PhosphorIcon; text: ReactNode }[]
    foot?: ReactNode
    className?: string
}) {
    return (
        <div className={cx('ui-list-card', className)}>
            <div className="ui-list-card-top">
                <span className="ui-item-title">{title}</span>
                {status}
            </div>
            {note}
            {details.map((d, i) => <div key={i} className="ui-meta"><Icon icon={d.icon} size={16} />{d.text}</div>)}
            {foot && <div className="ui-list-card-foot">{foot}</div>}
        </div>
    )
}
