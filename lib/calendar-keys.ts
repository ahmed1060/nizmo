/**
 * Moving around a calendar's days with the keyboard (WAI-ARIA date picker
 * pattern): the arrows a day or a week, Home and End to the start or end of
 * the week, Page Up and Page Down a month. Left and right follow reading
 * direction, so in Arabic the right arrow goes to the day before.
 *
 * Dates are local "YYYY-MM-DD" strings, as the pickers keep them.
 */

export function isoOf(date: Date): string {
    const y = String(date.getFullYear()).padStart(4, "0")
    const m = String(date.getMonth() + 1).padStart(2, "0")
    const d = String(date.getDate()).padStart(2, "0")
    return `${y}-${m}-${d}`
}

function dateOf(iso: string): Date {
    const [y, m, d] = iso.split("-").map(Number)
    return new Date(y, m - 1, d)
}

/**
 * Where the keyboard enters a month's days, given its first ("YYYY-MM-01"):
 * that day, or the first that may be chosen where that falls later in the
 * same month, so the arrows can move on from it.
 */
export function firstAllowedDay(monthFirst: string, minDate?: string | null): string {
    const min = minDate ? minDate.slice(0, 10) : null
    return min && min > monthFirst && min.slice(0, 7) === monthFirst.slice(0, 7) ? min : monthFirst
}

/**
 * The day a key moves to, kept inside a picker's first and last allowed
 * day: a move that would leave them doesn't happen, as the month arrows stop
 * at them (LATER_CHANGES_PLAN.md §7.49).
 */
export function moveDayWithin(iso: string, key: string, rtl: boolean, minDate?: string | null, maxDate?: string | null): string | null {
    const to = moveDay(iso, key, rtl)
    if (!to) return null
    if (minDate && to < minDate.slice(0, 10)) return null
    if (maxDate && to > maxDate.slice(0, 10)) return null
    return to
}

/** The day a key moves to from `iso`, or null if the key doesn't move. */
export function moveDay(iso: string, key: string, rtl: boolean): string | null {
    const date = dateOf(iso)
    const forward = rtl ? "ArrowLeft" : "ArrowRight"
    const back = rtl ? "ArrowRight" : "ArrowLeft"
    switch (key) {
        case forward: date.setDate(date.getDate() + 1); break
        case back: date.setDate(date.getDate() - 1); break
        case "ArrowDown": date.setDate(date.getDate() + 7); break
        case "ArrowUp": date.setDate(date.getDate() - 7); break
        case "Home": date.setDate(date.getDate() - date.getDay()); break
        case "End": date.setDate(date.getDate() + (6 - date.getDay())); break
        case "PageDown":
        case "PageUp": {
            const step = key === "PageDown" ? 1 : -1
            const day = date.getDate()
            date.setDate(1)
            date.setMonth(date.getMonth() + step)
            // The same day of the month, or the last one when it is shorter (31 Jan → 28 Feb).
            const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
            date.setDate(Math.min(day, last))
            break
        }
        default: return null
    }
    const year = date.getFullYear()
    return year >= FIRST_YEAR && year <= LAST_YEAR ? isoOf(date) : null
}

/** The first day of the month `iso` is in, for showing that month. */
export function monthOf(iso: string): Date {
    const d = dateOf(iso)
    return new Date(d.getFullYear(), d.getMonth(), 1)
}

/** The four-digit Gregorian years handled by the date fields. */
const FIRST_YEAR = 100
const LAST_YEAR = 9999
const YEARS_EITHER_SIDE = 20

export function monthIndex(date: Date): number {
    return date.getFullYear() * 12 + date.getMonth()
}

export function monthAt(index: number): Date {
    return new Date(Math.floor(index / 12), index % 12, 1)
}

export function calendarBounds(minDate?: string | null, maxDate?: string | null) {
    const first = minDate ? monthIndex(monthOf(minDate.slice(0, 10))) : NaN
    const last = maxDate ? monthIndex(monthOf(maxDate.slice(0, 10))) : NaN
    return {
        first: Number.isFinite(first) ? first : FIRST_YEAR * 12,
        last: Number.isFinite(last) ? last : LAST_YEAR * 12 + 11,
    }
}

/** Render only the years near the current position, with access to either adjacent page. */
export function yearPage(anchor: number, first: number, last: number) {
    const at = Math.min(last, Math.max(first, anchor))
    const start = Math.max(first, at - YEARS_EITHER_SIDE)
    const end = Math.min(last, at + YEARS_EITHER_SIDE)
    return {
        active: at,
        years: Array.from({ length: end - start + 1 }, (_, i) => start + i),
        earlier: start > first ? Math.max(first, start - YEARS_EITHER_SIDE - 1) : null,
        later: end < last ? Math.min(last, end + YEARS_EITHER_SIDE + 1) : null,
    }
}
