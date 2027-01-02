// Shared badge styling for the ObligationRecurrence enum
// (ONE_TIME | DAILY | WEEKLY | MONTHLY | YEARLY), used by both the
// obligations list card and the obligation detail header so the two views
// agree on colour and label. An unrecognised value (or a row from before the
// column existed) looks up to undefined, and each caller renders no badge
// rather than a raw translation key.
export const RECURRENCE_STYLE: Record<string, { bg: string; color: string; labelKey: string }> = {
    ONE_TIME: { bg: '#f1f5f9', color: '#475569', labelKey: 'recurrence_one_time' },
    DAILY: { bg: '#ffedd5', color: '#c2410c', labelKey: 'recurrence_daily' },
    WEEKLY: { bg: '#e0f2fe', color: '#0369a1', labelKey: 'recurrence_weekly' },
    MONTHLY: { bg: '#ede9fe', color: '#5b21b6', labelKey: 'recurrence_monthly' },
    YEARLY: { bg: '#dcfce7', color: '#166534', labelKey: 'recurrence_yearly' },
}

/**
 * The deadline of the instance that follows `deadline`.
 *
 * MONTHLY and YEARLY clamp rather than overflow. The native `setMonth` turned
 * a 31 January monthly obligation into 3 March — February never got an
 * instance, and the deadline then drifted to the 3rd of every month
 * thereafter. `setFullYear` did the same to 29 February, landing on 1 March.
 *
 * DAILY and WEEKLY need no clamping: a day added rolls across month and year
 * boundaries correctly, since every day and every week is a fixed length.
 *
 * `day` is the day of the month the series keeps (LATER_CHANGES_PLAN.md
 * §7.86): a monthly or yearly one counts to it, clamped to the month's last.
 * Without it, the deadline's own day is all there is, so a 31 January series
 * becomes 28 February and then stays on the 28th.
 *
 * Counted on UTC's calendar wherever it runs, as the overnight run is: a
 * browser in Cairo, past midnight there, is otherwise a day ahead, and puts
 * the day a series keeps in another month.
 *
 * Returns null for a recurrence with no next instance, so a caller cannot
 * mistake "does not recur" for "recurs today".
 */
export function nextOccurrence(deadline: Date, recurrence: string, day?: number | null): Date | null {
    switch (recurrence) {
        case 'DAILY': return daysOn(deadline, 1)
        case 'WEEKLY': return daysOn(deadline, 7)
        case 'MONTHLY': return monthsOn(deadline, 1, day)
        case 'YEARLY': return monthsOn(deadline, 12, day)
        default: return null
    }
}

function daysOn(date: Date, days: number): Date {
    const result = new Date(date.getTime())
    result.setUTCDate(result.getUTCDate() + days)
    return result
}

/** That many months on, on `day` or the date's own, or the month's last when it's shorter. */
function monthsOn(date: Date, months: number, day?: number | null): Date {
    const result = new Date(date.getTime())
    // To the 1st before the month moves, so it can't overflow into the next.
    result.setUTCDate(1)
    result.setUTCMonth(result.getUTCMonth() + months)
    const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
    result.setUTCDate(Math.min(day || date.getUTCDate(), last))
    return result
}

/** What an obligation keeps about its series (LATER_CHANGES_PLAN.md §7.86), dates as read or as sent to the page. */
export type Repeating = {
    deadline: Date | string
    recurrence?: string | null
    repeatStoppedAt?: Date | string | null
    nextDeadline?: Date | string | null
    repeatBase?: Date | string | null
    repeatDay?: number | null
}

/** The next one: its deadline, and what it keeps about the series in its turn. */
export type NextRepeat = { deadline: Date; repeatBase: Date | null; repeatDay: number | null }

const utcDay = (date: Date) => date.toISOString().slice(0, 10)

/** Whether a series keeps a day of the month: a daily or weekly one doesn't. */
const keepsDay = (recurrence: string | null | undefined) => recurrence === 'MONTHLY' || recurrence === 'YEARLY'

/** The day of the month its series keeps: the one it was given, or its deadline's. */
const dayKept = (item: Repeating) => keepsDay(item.recurrence) ? item.repeatDay ?? new Date(item.deadline).getUTCDate() : null

/**
 * The date the series itself comes to next, whether or not the next one was
 * moved off it: counted from this one's own usual date, when only it was
 * moved, to the first after its deadline. Null when it doesn't repeat.
 */
export function usualNext(item: Repeating): Date | null {
    if (!item.recurrence) return null
    // Picked by hand: the date it replaced, or, moved from then on, the date itself.
    if (item.nextDeadline) return new Date(item.repeatBase ?? item.nextDeadline)
    const deadline = new Date(item.deadline)
    const day = dayKept(item)
    let next = nextOccurrence(new Date(item.repeatBase ?? deadline), item.recurrence, day)
    while (next && next.getTime() <= deadline.getTime()) next = nextOccurrence(next, item.recurrence, day)
    return next
}

/**
 * The next one of a repeating obligation (LATER_CHANGES_PLAN.md §7.86): the
 * date picked for it by hand, or the series' own. It carries the day of the
 * month the series keeps, and, moved on its own, its usual date, so the one
 * after it is back on the series'. Null once stopped, or when it doesn't
 * repeat.
 */
export function nextRepeat(item: Repeating): NextRepeat | null {
    if (item.repeatStoppedAt) return null
    const usual = usualNext(item)
    if (!usual || !nextOccurrence(usual, item.recurrence ?? '')) return null
    if (!item.nextDeadline) return { deadline: usual, repeatBase: null, repeatDay: dayKept(item) }
    return { deadline: new Date(item.nextDeadline), repeatBase: item.repeatBase ? usual : null, repeatDay: dayKept(item) }
}

/**
 * What an obligation keeps once `to` is picked for its next one
 * (LATER_CHANGES_PLAN.md §7.86): from then on, the series goes on from it;
 * `once`, for the next one only, it keeps the usual date that one replaced. A
 * daily one just waits until the date, either way, and the usual date itself
 * is the series' own. The next one must be there to move (nextRepeat).
 */
export function pickNext(item: Repeating, to: Date, once: boolean): { nextDeadline: Date; repeatBase: Date | null; repeatDay: number | null } {
    const usual = usualNext(item)
    if (usual && usual.getTime() === to.getTime()) return { nextDeadline: to, repeatBase: null, repeatDay: dayKept(item) }
    if (once && item.recurrence !== 'DAILY') return { nextDeadline: to, repeatBase: usual, repeatDay: dayKept(item) }
    return { nextDeadline: to, repeatBase: null, repeatDay: keepsDay(item.recurrence) ? to.getUTCDate() : null }
}

/**
 * What an obligation keeps about its series once its own deadline or how
 * often it repeats is edited (LATER_CHANGES_PLAN.md §7.86). Repeating
 * differently, it starts over from its deadline. Only the time changed, the
 * dates kept take it too. On another day, a next one picked by hand stays as
 * picked while it's still after the deadline; otherwise the series goes on
 * from the new day, as it did before any of this was kept.
 */
export function seriesAfterEdit(item: Repeating, to: { deadline: Date; recurrence: string }): Required<Pick<NextRepeat, 'repeatBase' | 'repeatDay'>> & { nextDeadline: Date | null } {
    const from = new Date(item.deadline)
    const kept = {
        nextDeadline: item.nextDeadline ? new Date(item.nextDeadline) : null,
        repeatBase: item.repeatBase ? new Date(item.repeatBase) : null,
        repeatDay: item.repeatDay ?? null,
    }
    if (to.recurrence !== item.recurrence) return { nextDeadline: null, repeatBase: null, repeatDay: null }
    if (to.deadline.getTime() === from.getTime()) return kept
    if (utcDay(to.deadline) === utcDay(from)) {
        const by = to.deadline.getTime() - from.getTime()
        const moved = (date: Date | null) => date && new Date(date.getTime() + by)
        return { ...kept, nextDeadline: moved(kept.nextDeadline), repeatBase: moved(kept.repeatBase) }
    }
    if (kept.nextDeadline && kept.nextDeadline.getTime() > to.deadline.getTime()) return kept
    return { nextDeadline: null, repeatBase: null, repeatDay: null }
}
