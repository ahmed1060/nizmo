import Link from 'next/link'
import type { ReactNode } from 'react'
import { WarningIcon } from '@phosphor-icons/react/ssr'
import { BackLink } from './BackLink'
import { ButtonDownload } from './Button'
import { Icon, type PhosphorIcon } from './Icon'
import type { StatusTone } from './StatusBadge'
import { cx } from './cx'

/**
 * The smaller building blocks (DESIGN.md §5.5): the page header and layout,
 * sections, panels and cards, rows, total tiles and the empty state. None of
 * them holds state, so server pages use them as they are.
 */

/**
 * The page's title, an optional one-line subtitle, and its primary action on
 * the end side, with at most one secondary action beside it. A page that
 * belongs to another, such as a client's page under Clients, has a back link
 * to it above the title, which goes to the list as it was left (BackLink). A
 * page about one thing of the viewer's, such as a client's tax position in
 * the client's area, can name it above the title instead (DESIGN.md §5.5, A
 * client's tax position).
 */
export function PageHeader({ title, subtitle, action, actionsPaired, back, overline }: {
    title: ReactNode
    subtitle?: ReactNode
    action?: ReactNode
    /** On phones, the actions two to a line, as Home's: a page with more under them to reach. */
    actionsPaired?: boolean
    back?: { href: string; label: ReactNode }
    overline?: ReactNode
}) {
    return (
        <header className="ui-page-header">
            <div className="ui-page-heading">
                {back && <BackLink href={back.href} label={back.label} />}
                {overline && <p className="ui-page-overline">{overline}</p>}
                <h1 className="ui-page-title">{title}</h1>
                {subtitle && <p className="ui-page-subtitle">{subtitle}</p>}
            </div>
            {action && <div className={actionsPaired ? 'ui-page-actions ui-page-actions-paired' : 'ui-page-actions'}>{action}</div>}
        </header>
    )
}

/**
 * An item's facts on its own page, such as a client's owner and phone: each
 * a label above its value, up to three in a row on computers, or four where
 * a page draws them so, such as the tax position statement (PR 352), two to
 * a row on phones then.
 */
export function Details({ items, columns = 3 }: { items: { label: ReactNode; value: ReactNode }[]; columns?: 3 | 4 }) {
    return (
        <dl className={columns === 4 ? 'ui-details ui-details-4' : 'ui-details'}>
            {items.map((item, i) => (
                <div key={i} className="ui-detail">
                    <dt>{item.label}</dt>
                    <dd>{item.value}</dd>
                </div>
            ))}
        </dl>
    )
}

/** A page's parts, stacked with the space between sections. */
export function Page({ children }: { children: ReactNode }) {
    return <div className="ui-page">{children}</div>
}

/** Sections side by side on computers, one under the other on phones. */
export function Columns({ children }: { children: ReactNode }) {
    return <div className="ui-columns">{children}</div>
}

/** A part of a page made of several panels, under its heading, with an optional link such as "View all". */
export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
    return (
        <section className="ui-section">
            <div className="ui-section-head">
                <h2 className="ui-section-title">{title}</h2>
                {action}
            </div>
            {children}
        </section>
    )
}

/**
 * A quiet link on the end of a section's heading, such as "View all", or a
 * file to download, such as Payroll's register: that's a plain link, which
 * the browser fetches itself, where the app's own would fetch it as a page.
 */
export function SectionLink({ href, download, children }: { href: string; download?: boolean; children: ReactNode }) {
    if (download) return <ButtonDownload variant="quiet" size="sm" href={href}>{children}</ButtonDownload>
    return <Link href={href} className="ui-btn ui-btn-quiet ui-btn-sm">{children}</Link>
}

/**
 * Which period a page is about, such as Payroll's month (DESIGN.md §5.3): its
 * selects, each a Field, in a panel under the page header. The page keeps
 * the period in its address.
 */
export function PeriodBar({ children }: { children: ReactNode }) {
    return <div className="ui-panel ui-period">{children}</div>
}

/**
 * A short list in a panel, a row per item, with its Pager as `footer` where
 * it's shown a page at a time. A full list with filters is a DataList.
 */
export function Rows({ label, footer, children }: { label: string; footer?: ReactNode; children: ReactNode }) {
    if (footer) return <div className="ui-panel"><ul className="ui-rows" aria-label={label}>{children}</ul>{footer}</div>
    return <ul className="ui-panel ui-rows" aria-label={label}>{children}</ul>
}

/**
 * One row: the title and an optional detail line on the start side, and its
 * status, date or count on the end side. A row with `href` is a link. A note
 * goes under the detail line, such as what a template is for; a list of them,
 * a line each, such as a request and its response. The row you came to see,
 * such as the one a notification opened, is `selected`.
 */
export function Row({ href, title, detail, detailIcon, note, end, tone }: {
    href?: string
    title: ReactNode
    detail?: ReactNode
    detailIcon?: PhosphorIcon
    note?: ReactNode | ReactNode[]
    end?: ReactNode
    tone?: 'overdue' | 'selected'
}) {
    const notes = (Array.isArray(note) ? note : [note]).filter(n => n !== null && n !== undefined && n !== false && n !== '')
    const inside = (
        <>
            <span className="ui-row-main">
                <span className="ui-item-title">{title}</span>
                {detail && <span className="ui-item-detail">{detailIcon && <Icon icon={detailIcon} size={16} />}{detail}</span>}
                {notes.map((n, i) => <span key={i} className="ui-item-note">{n}</span>)}
            </span>
            {end && <span className="ui-row-end">{end}</span>}
        </>
    )
    return (
        <li data-tone={tone}>
            {href ? <Link href={href} className="ui-row">{inside}</Link> : <div className="ui-row">{inside}</div>}
        </li>
    )
}

/** A level-1 panel with nothing inside it set: for lists and other blocks that lay out their own insides. */
export function Panel({ children, className }: { children: ReactNode; className?: string }) {
    return <div className={cx('ui-panel', className)}>{children}</div>
}

/**
 * A panel with its own padding, for things that aren't lists, such as a
 * settings section. One that needs someone before going on, or says
 * something is wrong, takes that tone: a bar on its start edge in the
 * meaning's colour (DESIGN.md §5.5). Its title says what it is.
 */
export function Card({ title, subtitle, titleAside, actions, children, className, tone, role }: {
    title?: ReactNode
    /** A line under the title, such as how what's in it is ordered (DESIGN.md §5.5, PR 338). */
    subtitle?: ReactNode
    /** Right after the title, outside it: a guide's button (DESIGN.md §5.2, PR 282). */
    titleAside?: ReactNode
    actions?: ReactNode; children: ReactNode; className?: string; tone?: 'waiting' | 'problem'
    /** status: read out when it appears, such as what became of a check-in. */
    role?: 'status'
}) {
    const name = title && (titleAside
        ? <div className="ui-card-title-group"><h2 className="ui-card-title">{title}</h2>{titleAside}</div>
        : <h2 className="ui-card-title">{title}</h2>)
    const heading = name && (subtitle ? <div className="ui-card-heading">{name}<p className="ui-card-subtitle">{subtitle}</p></div> : name)
    return (
        <section className={cx('ui-panel ui-card', className)} data-tone={tone} role={role}>
            {(title || actions) && (
                <div className="ui-card-head">
                    {heading}
                    {actions}
                </div>
            )}
            {children}
        </section>
    )
}

/**
 * A note above the page (DESIGN.md §5.5), for something true on every page
 * for now, such as a company's free trial: what's so, with its meaning's bar
 * on its start edge, and the one thing to do about it on its end side, if it
 * can be done there. It can't be closed: it's drawn until what it says stops
 * being true. Read out once, as it appears, and at once for a problem.
 */
export function PageNote({ tone, children, action }: { tone: 'neutral' | 'waiting' | 'problem'; children: ReactNode; action?: ReactNode }) {
    return (
        <div className="ui-panel ui-page-note" data-tone={tone} role={tone === 'problem' ? 'alert' : 'status'}>
            <p className="ui-page-note-text">{children}</p>
            {action && <div className="ui-page-note-action">{action}</div>}
        </div>
    )
}

/**
 * What's wrong with what a section shows, over it (TAX_SERVER_PLAN.md): the
 * problem in a few words, then what it means for what's below. In the
 * problem's own colours, with its icon, and read out at once. It can't be
 * closed: it's drawn until what it says is over.
 */
export function ProblemNote({ title, children }: { title: ReactNode; children: ReactNode }) {
    return (
        <div className="ui-problem-note" role="alert">
            <Icon icon={WarningIcon} size={20} />
            <div>
                <p className="ui-problem-note-title">{title}</p>
                <p>{children}</p>
            </div>
        </div>
    )
}

export type Tile = {
    label: ReactNode
    value: ReactNode
    /** A short line under the value, such as "This month". */
    note?: ReactNode
    /** The list the tile counts: the whole tile goes there. */
    href?: string
    /** What can be done about it, on its value's line. */
    action?: ReactNode
}

/**
 * When items in a list are picked: how many, what can be done to all of them,
 * and Clear selection on the end side. The page shows it only while something
 * is picked.
 */
export function SelectionBar({ count, children, clear, sticky = false }: {
    count: ReactNode
    children: ReactNode
    clear: ReactNode
    /** Kept in view under the top bar as the list scrolls, for one that selects across pages. */
    sticky?: boolean
}) {
    return (
        <div className="ui-panel ui-selectionbar" data-sticky={sticky || undefined}>
            <span className="ui-selectionbar-count" aria-live="polite">{count}</span>
            {children}
            <span className="ui-selectionbar-clear">{clear}</span>
        </div>
    )
}

export type DonutPart = {
    key: string
    label: ReactNode
    value: number
    /** The part's meaning, which decides its colour (DESIGN.md §2.3). */
    tone: StatusTone
    /** The value as the page writes it, such as "٣" or "2 days". */
    count?: ReactNode
    /** Its share of the total as the page writes it, such as "30%" or "٣٠٪". */
    share?: ReactNode
    /** What the part counts: its legend row goes there. */
    href?: string
}

/**
 * How a whole splits into a few parts (DESIGN.md §5.5): a thin ring of
 * rounded, separated parts in the chart colours, the total in its middle, and
 * a legend with each part's word, count and share. The legend is what screen
 * readers read; the ring is a picture of it.
 *
 * The ring has an arc for every part, an empty one too, in the legend's
 * order, so legend row n and arc n are the same part: pointing at a row fades
 * the other arcs in the stylesheet, with no script.
 */
export function DonutChart({ label, parts, total, totalLabel, emptyLabel, compact }: {
    /** What the chart shows, naming the legend for screen readers. */
    label: string
    parts: DonutPart[]
    /** The total, as the page writes it; null while it isn't known (§5.5). */
    total: ReactNode
    totalLabel: ReactNode
    /** Said in place of the legend when there's nothing to count. */
    emptyLabel: ReactNode
    /** Home's: a smaller ring and less room around it, everything else the same. */
    compact?: boolean
}) {
    const values = parts.map(p => Math.max(0, p.value))
    // A total with its unit, such as "12 days", steps down a size to stay
    // clear of the ring.
    const longTotal = typeof total === 'string' && [...total].length > 5
    const sum = values.reduce((a, b) => a + b, 0)
    const arcs = donutArcs(values)
    // A part with the same meaning as an earlier one takes a deeper shade of
    // it, so Approved and Completed read as two.
    const seen = new Set<StatusTone>()
    const shade = parts.map((p, i) => {
        if (values[i] === 0) return undefined
        const again = seen.has(p.tone)
        seen.add(p.tone)
        return again ? '2' : undefined
    })
    return (
        <div className={compact ? 'ui-panel ui-donut ui-donut-compact' : 'ui-panel ui-donut'}>
            <div className="ui-donut-ring">
                <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                    {sum === 0
                        ? <circle className="ui-donut-track" cx="50" cy="50" r={RADIUS} />
                        : (
                            <g transform="rotate(-90 50 50)">
                                {parts.map((p, i) => (
                                    <circle
                                        key={p.key}
                                        className="ui-donut-arc"
                                        data-tone={p.tone}
                                        data-shade={shade[i]}
                                        data-empty={values[i] === 0 || undefined}
                                        cx="50" cy="50" r={RADIUS}
                                        strokeDasharray={arcs[i]?.dash}
                                        strokeDashoffset={arcs[i]?.offset}
                                    />
                                ))}
                            </g>
                        )}
                </svg>
                {total != null && (
                    <div className={cx('ui-donut-total', longTotal && 'ui-donut-total-long')}>
                        <strong>{total}</strong>
                        <span>{totalLabel}</span>
                    </div>
                )}
            </div>
            {sum === 0 ? <p className="ui-donut-empty">{emptyLabel}</p> : (
                <ul className="ui-donut-legend" aria-label={label}>
                    {parts.map((p, i) => {
                        // The spaces keep a screen reader from running the
                        // word, the count and the share together.
                        const inside = (
                            <>
                                <span className="ui-donut-mark" data-tone={p.tone} data-shade={shade[i]} aria-hidden="true" />
                                <span className="ui-donut-label">{p.label}</span>{' '}
                                <span className="ui-donut-count">{p.count ?? p.value}</span>
                                {p.share !== undefined && <>{' '}<span className="ui-donut-share">{p.share}</span></>}
                            </>
                        )
                        return (
                            <li key={p.key} data-empty={values[i] === 0 || undefined}>
                                {p.href ? <Link href={p.href} className="ui-donut-row">{inside}</Link> : <div className="ui-donut-row">{inside}</div>}
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}

/** The ring's radius and thickness in its 100-wide box: 160px across, 16px thick. */
const RADIUS = 44
const STROKE = 10
const RING = 2 * Math.PI * RADIUS
/** The clear space between two parts, along the ring. */
const GAP = 3

/**
 * Each part's dash along the ring, worked out before drawing rather than
 * added up while drawing, so a cached piece of a render can't land at the
 * wrong angle. A part's rounded ends reach half the ring's thickness past
 * its dash, so the dash is shorter by that and by the gap. One part alone is
 * the whole ring, with no gap and no ends.
 */
export function donutArcs(values: number[]): ({ dash?: string; offset?: number } | undefined)[] {
    const sum = values.reduce((a, b) => a + Math.max(0, b), 0)
    const drawn = values.filter(v => v > 0).length
    let start = 0
    return values.map(v => {
        if (v <= 0 || sum === 0) return undefined
        if (drawn === 1) return {}
        const length = (v / sum) * RING
        const dash = Math.max(0, length - GAP - STROKE)
        const at = start + GAP / 2 + STROKE / 2
        start += length
        return { dash: `${round(dash)} ${round(RING)}`, offset: -round(at) }
    })
}

const round = (n: number) => Math.round(n * 1000) / 1000

/**
 * Totals above a list: up to four in a row on computers, two on phones.
 * `compact`, for counts alone, as Home's Needs your decision: more to a row,
 * and on phones each label beside its count.
 */
export function TotalTiles({ items, compact }: { items: Tile[]; compact?: boolean }) {
    return (
        <dl className={compact ? 'ui-tiles ui-tiles-compact' : 'ui-tiles'}>
            {items.map((item, i) => (
                <div key={i} className="ui-panel ui-tile">
                    <dt>{item.href ? <Link href={item.href} className="ui-tile-link">{item.label}</Link> : item.label}</dt>
                    <dd>{item.value}</dd>
                    {item.note && <dd className="ui-tile-note">{item.note}</dd>}
                    {item.action && <dd className="ui-tile-action">{item.action}</dd>}
                </div>
            ))}
        </dl>
    )
}

/**
 * A card of one line (DESIGN.md §5.5, Line card): its title, and a few short
 * facts on the end side, such as the client records expired and expiring
 * soon. Each fact with `href` is a link; with the card's own, all of it is one.
 */
export function LineCard({ title, icon, href, items }: {
    title: ReactNode
    icon?: PhosphorIcon
    href?: string
    items: { key: string; content: ReactNode; href?: string }[]
}) {
    const name = <>{icon && <Icon icon={icon} size={18} />}{title}</>
    return (
        <section className="ui-panel ui-line-card">
            <h2 className="ui-line-card-title">{href ? <Link href={href} className="ui-line-card-whole">{name}</Link> : name}</h2>
            <ul className="ui-line-card-items">
                {items.map(item => (
                    <li key={item.key}>{item.href ? <Link href={item.href} className="ui-line-card-link">{item.content}</Link> : item.content}</li>
                ))}
            </ul>
        </section>
    )
}

/**
 * Holds the room of the largest of what can show in one place, so whichever
 * does, nothing below it moves: a card that loads its own data, such as face
 * verification's on System settings, is as tall loading as loaded. Each of
 * `room` sits hidden in the same place as what shows, out of reach of the
 * keyboard and unheard by screen readers; `className` lays out each alike.
 */
export function Reserve({ room, className, children }: { room: ReactNode[]; className?: string; children?: ReactNode }) {
    return (
        <div className="ui-reserve">
            {room.map((r, i) => <div key={i} className={cx('ui-reserve-room', className)} aria-hidden="true" inert>{r}</div>)}
            <div className={className}>{children}</div>
        </div>
    )
}

/** What's missing, and the button to add one: an empty list is a place to start. */
export function EmptyState({ icon, title, detail, action }: { icon: PhosphorIcon; title: ReactNode; detail?: ReactNode; action?: ReactNode }) {
    return (
        <div className="ui-empty">
            <Icon icon={icon} size={40} />
            <p className="ui-empty-title">{title}</p>
            {detail && <p className="ui-empty-detail">{detail}</p>}
            {action}
        </div>
    )
}
