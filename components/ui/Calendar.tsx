'use client'

import { createPortal } from 'react-dom'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useHydrated } from '@/lib/useHydrated'
import { useNow } from '@/lib/useNow'
import { calendarBounds, isoOf, monthAt, monthIndex, yearPage } from '@/lib/calendar-keys'
import { calendarPlace, wholeHeight } from '@/lib/calendar-place'
import { growsFrom } from '@/lib/grows-from'
import { dayLabel, dayNumber, monthCells, monthName, monthTitle, weekdays, yearName } from '@/lib/calendar-text'
import type { PickerKeys } from '@/lib/usePickerKeyboard'
import { Button, classes } from './Button'
import { Icon } from './Icon'

/**
 * Puts a calendar against its field (lib/calendar-place.ts), no taller than
 * the room it has there, as custom properties the CSS uses on a computer
 * only: on a phone it's in the middle of the screen whatever they say. It
 * grows from its corner by the field's start edge as it comes in
 * (DESIGN.md §8).
 */
function placeAgainst(panel: HTMLElement | null, field: HTMLElement | null) {
    if (!panel || !field) return
    const view = document.documentElement
    const rtl = getComputedStyle(field).direction === 'rtl'
    const spot = calendarPlace(field.getBoundingClientRect(), { width: panel.offsetWidth, height: wholeHeight(panel) },
        { width: view.clientWidth, height: view.clientHeight }, rtl)
    panel.style.setProperty('--calendar-start', `${spot.start}px`)
    panel.style.setProperty('--calendar-max-height', `${spot.maxHeight}px`)
    panel.style.setProperty('--calendar-origin', growsFrom('start', spot.top !== undefined, rtl))
    if (spot.top !== undefined) {
        panel.style.setProperty('--calendar-top', `${spot.top}px`)
        panel.style.removeProperty('--calendar-bottom')
    } else {
        panel.style.setProperty('--calendar-bottom', `${spot.bottom}px`)
        panel.style.removeProperty('--calendar-top')
    }
}

/** How a day looks: picked (a date, or a range's first or last day), or between a range's ends. */
export type DayLook = { picked?: boolean; inRange?: boolean }

/**
 * A date field's calendar (DESIGN.md §5.3), drawn on the page's body so a
 * dialog's edge can't cut it off. On a computer it's fixed under its field,
 * from its start edge, or above it when there's no room below, and follows
 * the field as the page scrolls; a click elsewhere closes it and goes on to
 * what was clicked. On a phone the CSS puts it in the middle of the screen
 * over the dimmed page, and a tap on that closes it without reaching what's
 * under it.
 *
 * The keyboard is usePickerKeyboard's (lib/usePickerKeyboard.ts): focus goes
 * in on opening, Tab stays inside, Escape closes it, and the focus goes back
 * to the field.
 */
export function CalendarPopup({ open, onClose, opener, keys, label, children }: {
    open: boolean
    onClose: () => void
    /** The field's button: placed against, and a press on it isn't a click elsewhere. */
    opener: RefObject<HTMLElement | null>
    keys: PickerKeys
    /** What it's for, as the field's label says. */
    label: string
    children: ReactNode
}) {
    const mounted = useHydrated()
    const layer = useRef<HTMLDivElement>(null)
    const popup = keys.popupProps.ref
    const close = useRef(onClose)
    useEffect(() => { close.current = onClose })

    // Before it's painted, and after each redraw: another month can be a row taller.
    useLayoutEffect(() => { if (open && mounted) placeAgainst(popup.current, opener.current) })

    useEffect(() => {
        if (!open || !mounted) return
        let frame = 0
        const follow = () => {
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(() => placeAgainst(popup.current, opener.current))
        }
        const outside = (e: PointerEvent) => {
            const target = e.target as Node
            // The dimmed page on a phone closes it on its own click, below.
            if (popup.current?.contains(target) || opener.current?.contains(target) || target === layer.current) return
            close.current()
        }
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
        const content = popup.current?.querySelector('.ui-calendar-content')
        if (content) observer?.observe(content)
        window.addEventListener('scroll', follow, true)
        window.addEventListener('resize', follow)
        document.addEventListener('pointerdown', outside)
        return () => {
            observer?.disconnect()
            cancelAnimationFrame(frame)
            window.removeEventListener('scroll', follow, true)
            window.removeEventListener('resize', follow)
            document.removeEventListener('pointerdown', outside)
        }
    }, [open, mounted, opener, popup])

    if (!open || !mounted) return null
    return createPortal(
        <div ref={layer} className="ui-calendar-layer" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
            {/* A click inside goes no further up the page than the calendar. */}
            <div {...keys.popupProps} aria-label={label} className="ui-calendar" onClick={e => e.stopPropagation()}>
                {children}
            </div>
        </div>,
        document.body,
    )
}

type CalendarView = { kind: 'days' | 'months' } | { kind: 'years'; anchor: number }

/** A browsable period and its dates, with separate month and year shortcuts. */
export function CalendarMonth({ month, onMonth, minDate, maxDate, today, look, onPick, keys }: {
    /** The first of the month shown. */
    month: Date
    onMonth: (month: Date) => void
    minDate?: string | null
    maxDate?: string | null
    /** Today, "YYYY-MM-DD"; the browser's own day when not given. */
    today?: string
    look: (iso: string) => DayLook
    onPick: (iso: string) => void
    keys: PickerKeys
}) {
    const { t, locale } = useLanguage()
    const now = useNow()
    const todayIso = today ?? isoOf(new Date(now))
    const [view, setView] = useState<CalendarView>({ kind: 'days' })
    const [focusedYear, setFocusedYear] = useState<number | null>(null)
    const monthButton = useRef<HTMLButtonElement>(null)
    const yearButton = useRef<HTMLButtonElement>(null)
    const options = useRef<HTMLDivElement>(null)
    const optionsId = useId()
    const displayed = monthIndex(month)
    const monthNumber = month.getMonth()
    const year = month.getFullYear()
    const { first, last } = calendarBounds(minDate, maxDate)
    const years = view.kind === 'years' ? yearPage(view.anchor, Math.floor(first / 12), Math.floor(last / 12)) : null
    const canStep = (by: number) => by < 0 ? displayed > first : displayed < last
    const step = (by: number) => {
        if (view.kind === 'days' && canStep(by)) onMonth(monthAt(displayed + by))
    }
    const showYears = (anchor: number | null) => {
        if (anchor === null) return
        setFocusedYear(null)
        setView({ kind: 'years', anchor })
    }
    const browse = (index: number) => {
        const day = isoOf(monthAt(Math.min(last, Math.max(first, index))))
        setView({ kind: 'days' })
        keys.showDay(minDate && day < minDate ? minDate.slice(0, 10) : day)
    }

    // The highlighted month or year is the entry point for keyboard and touch.
    useLayoutEffect(() => {
        if (view.kind === 'days') return
        const list = options.current
        const button = list?.querySelector<HTMLButtonElement>('button[data-focus]:not(:disabled)')
            ?? list?.querySelector<HTMLButtonElement>('button:not(:disabled)')
        if (button && list) {
            button.focus({ preventScroll: true })
            list.scrollTop = button.offsetTop - (list.clientHeight - button.offsetHeight) / 2
        }
    }, [view])

    const leaveChooser = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || view.kind === 'days') return
        e.stopPropagation()
        e.preventDefault()
        const opener = view.kind === 'months' ? monthButton : yearButton
        setView({ kind: 'days' })
        opener.current?.focus()
    }

    const moveWithinChooser = (e: KeyboardEvent<HTMLDivElement>) => {
        if (!(e.target instanceof HTMLButtonElement)) return
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
        const index = buttons.indexOf(e.target)
        if (index === -1) return
        const next = ({
            ArrowDown: view.kind === 'months' ? 3 : 1, ArrowUp: view.kind === 'months' ? -3 : -1,
            ArrowLeft: locale === 'ar' ? 1 : -1, ArrowRight: locale === 'ar' ? -1 : 1,
        } as Record<string, number>)[e.key]
        if (next === undefined) return
        e.preventDefault()
        let target = index + next
        while (buttons[target]?.disabled) target += next
        buttons[target]?.focus()
    }

    return (
        <div className="ui-calendar-content" onKeyDown={leaveChooser}>
            <div className="ui-calendar-head">
                <Button variant="quiet" size="sm" className="ui-calendar-step" aria-disabled={view.kind !== 'days' || !canStep(-1) || undefined}
                    aria-label={t('calendar_prev_month')} onClick={() => step(-1)}>
                    <Icon icon={CaretLeftIcon} size={16} directional />
                </Button>
                <div className="ui-calendar-title">
                    <span className="ui-visually-hidden" aria-live="polite">{monthTitle(month, locale)}</span>
                    <button ref={monthButton} type="button" className={classes('quiet', 'sm', 'ui-calendar-period')} aria-expanded={view.kind === 'months'}
                        aria-controls={view.kind === 'months' ? optionsId : undefined}
                        aria-label={t('calendar_choose_month').replace('{month}', monthName(month, locale))}
                        onClick={() => setView({ kind: view.kind === 'months' ? 'days' : 'months' })}>
                        {monthName(month, locale)}
                    </button>
                    <button ref={yearButton} type="button" className={classes('quiet', 'sm', 'ui-calendar-period')} aria-expanded={view.kind === 'years'}
                        aria-controls={view.kind === 'years' ? optionsId : undefined}
                        aria-label={t('calendar_choose_year').replace('{year}', yearName(year, locale))}
                        onClick={() => view.kind === 'years' ? setView({ kind: 'days' }) : showYears(year)}>
                        {yearName(year, locale)}
                    </button>
                </div>
                <Button variant="quiet" size="sm" className="ui-calendar-step" aria-disabled={view.kind !== 'days' || !canStep(1) || undefined}
                    aria-label={t('calendar_next_month')} onClick={() => step(1)}>
                    <Icon icon={CaretRightIcon} size={16} directional />
                </Button>
            </div>
            {view.kind === 'months' && (
                <div id={optionsId} ref={options} className="ui-calendar-months" role="group" aria-label={t('calendar_months')}
                    onKeyDown={moveWithinChooser}>
                    {Array.from({ length: 12 }, (_, i) => {
                        const at = year * 12 + i
                        return <Button key={i} variant="quiet" size="sm" className="ui-calendar-option" aria-pressed={i === monthNumber}
                            data-focus={i === monthNumber || undefined} disabled={at < first || at > last} onClick={() => browse(at)}>
                            {monthName(monthAt(at), locale)}
                        </Button>
                    })}
                </div>
            )}
            {years && (
                <>
                    <div id={optionsId} ref={options} className="ui-calendar-years" role="group" aria-label={t('calendar_years')}
                        onKeyDown={moveWithinChooser}>
                        {years.years.map(option => (
                            <Button key={option} variant="quiet" size="sm" className="ui-calendar-option" aria-pressed={option === year}
                                data-focus={option === years.active || undefined} tabIndex={option === (focusedYear ?? years.active) ? 0 : -1}
                                onFocus={() => setFocusedYear(option)} onClick={() => browse(option * 12 + monthNumber)}>
                                {yearName(option, locale)}
                            </Button>
                        ))}
                    </div>
                    {(years.earlier !== null || years.later !== null) && (
                        <div className="ui-calendar-year-pages">
                            {years.earlier !== null && <Button variant="quiet" size="sm"
                                onClick={() => showYears(years.earlier)}>{t('calendar_earlier_years')}</Button>}
                            {years.later !== null && <Button variant="quiet" size="sm"
                                onClick={() => showYears(years.later)}>{t('calendar_later_years')}</Button>}
                        </div>
                    )}
                </>
            )}
            {view.kind === 'days' && <>
                <div className="ui-calendar-weekdays">
                    {weekdays(locale).map(day => (
                        <span key={day.full}><span aria-hidden="true">{day.short}</span><span className="ui-visually-hidden">{day.full}</span></span>
                    ))}
                </div>
                <div {...keys.gridProps} className="ui-calendar-days">
                    {monthCells(month).map((iso, i) => {
                        if (!iso) return <span key={`blank-${i}`} aria-hidden="true" />
                        const day = look(iso)
                        const isToday = iso === todayIso
                        return (
                            <button key={iso} type="button" {...keys.dayProps(iso, !!day.picked)} className="ui-calendar-day"
                                data-picked={day.picked || undefined} data-in-range={(!day.picked && day.inRange) || undefined}
                                data-today={isToday || undefined} aria-current={isToday ? 'date' : undefined}
                                aria-label={dayLabel(iso, locale)} onClick={() => onPick(iso)}>
                                {dayNumber(iso, locale)}
                            </button>
                        )
                    })}
                </div>
            </>}
        </div>
    )
}
