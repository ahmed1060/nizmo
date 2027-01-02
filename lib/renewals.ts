import { calendarDay } from "@/lib/calendar-day"
import { countingDeadline } from "@/lib/deadline-extension"
import { nextRepeat, pickNext, usualNext, type Repeating } from "@/lib/recurrence"
import { calendarDateStr, calendarParts, offsetMsIn } from "@/lib/time"

/**
 * The renewals register's days (LATER_CHANGES_PLAN.md §7.86; DESIGN.md §5.5),
 * shared by the page, its dialogs and the service, so a date one offers is a
 * date the other takes. Days are "YYYY-MM-DD" on the company's calendar. No
 * database here.
 */

/** How many one request changes or stops; the page sends more in turn. */
export const RENEWALS_AT_ONCE_MAX = 200
/** How many years ahead a next renewal may be picked. */
const YEARS_AHEAD = 5

/** One of the register's obligations, as its dialogs need it. */
export type RenewalPick = {
    id: string
    title: string
    client: { name: string; nameAr: string | null } | null
    recurrence: string
    /** Its deadline now, its next renewal, and the series' own date for that one. */
    current: string
    next: string
    usual: string
    /** The next one alone was moved off the usual date. */
    once: boolean
    /** The day of the month its series keeps. */
    keeps: number | null
    /** The first day its next renewal may be on. */
    from: string
    /** What it keeps of its series, and its company's timezone: the dates to come are worked out from these. */
    series: Series
    zone: string
}

/** What an obligation keeps of its series, as it's read. */
type Series = Repeating & { deadline: Date }

/** One of the register's rows, for somebody looking at it. */
export type Renewal = RenewalPick & {
    /** Moved for the next one only: the day of the one after it. */
    then: string | null
    /** Whether they may change its date or stop it. */
    mayChange: boolean
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** That day at noon in UTC, for counting days on, as lib/recurrence.ts does. */
const noon = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)) }
const dayOf = (date: Date) => date.toISOString().slice(0, 10)

/** A real day, as it's written. */
export const isDay = (raw: unknown): raw is string => typeof raw === "string" && DAY.test(raw) && dayOf(noon(raw)) === raw

/** The day after both today and the date that counts for the one there is now. */
export function firstRenewalDay(item: { deadline: Date | string; extendedTo?: Date | string | null }, timeZone: string, now: Date): string {
    const due = countingDeadline(item), deadline = new Date(item.deadline)
    const last = noon(calendarDateStr(new Date(Math.max(due.getTime(), deadline.getTime(), now.getTime())), timeZone))
    last.setUTCDate(last.getUTCDate() + 1)
    return dayOf(last)
}

/** Whether a next renewal may be on that day. */
export function renewalDayFits(day: string, from: string): boolean {
    return isDay(day) && day >= from && Number(day.slice(0, 4)) <= Number(from.slice(0, 4)) + YEARS_AHEAD
}

/** That day on the company's calendar, at the time of day `like` is there. */
export function onCompanyDay(day: string, like: Date, timeZone: string): Date {
    const [year, month, date] = day.split("-").map(Number)
    const at = calendarParts(like, timeZone)
    const wall = Date.UTC(year, month - 1, date, at.hour, at.minute, like.getUTCSeconds(), like.getUTCMilliseconds())
    // Wall time to an instant, by the offset in effect then (DST moves it).
    const guess = wall - offsetMsIn(new Date(wall), timeZone)
    return new Date(wall - offsetMsIn(new Date(guess), timeZone))
}

/**
 * The day of the month a series keeps, on the company's calendar. It's kept as
 * UTC's, as its deadlines are reckoned, which is the day before for one due at
 * midnight in Cairo: 31 there is the 1st here.
 */
export function keptOn(item: { deadline: Date; repeatDay?: number | null }, timeZone: string): number {
    const here = Number(calendarDateStr(item.deadline, timeZone).slice(8))
    if (!item.repeatDay) return here
    const there = item.deadline.getUTCDate()
    const moved = here === there ? 0 : here === there + 1 || (here === 1 && there > 27) ? 1 : -1
    return (item.repeatDay - 1 + moved + 31) % 31 + 1
}

/** What an obligation keeps once that day is picked for its next one: its usual date as it is, when that's the day. */
export function renewalOn(item: Series, day: string, once: boolean, timeZone: string) {
    const usual = usualNext(item)
    const to = usual && calendarDateStr(usual, timeZone) === day ? usual : onCompanyDay(day, item.deadline, timeZone)
    return pickNext(item, to, once)
}

/**
 * The next `count` renewals once `day` is picked for the first of them, as the
 * overnight run makes them: from what the obligation itself keeps, each then
 * read on the company's calendar. Counted from the days shown instead, one due
 * at midnight in Cairo came out on others (found by Codex on #688).
 */
export function renewalsAhead({ series, zone }: Pick<RenewalPick, "series" | "zone">, day: string, once: boolean, count = 3): string[] {
    const days: string[] = []
    let last: Repeating = { ...series, ...renewalOn(series, day, once, zone) }
    while (days.length < count) {
        const next = nextRepeat(last)
        if (!next) break
        days.push(calendarDateStr(next.deadline, zone))
        last = { ...next, recurrence: series.recurrence }
    }
    return days
}

/** The first day every one of them may renew on. */
export const firstDayForAll = (items: Pick<RenewalPick, "from">[]): string => items.reduce((last, i) => i.from > last ? i.from : last, "")

/** «٢٠ فبراير», with its year once it's another than today's. */
export function renewalDayText(day: string, today: string, locale: "en" | "ar"): string {
    return calendarDay(day).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", {
        day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    })
}
