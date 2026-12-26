import { addDays, weekdayOf, type Weekday } from "@/lib/attendance/calendar"

/**
 * Which day a company's reports go out, and what each covers
 * (LATER_CHANGES_PLAN.md §7.73). Pure: the company's work week and its days
 * off are passed in. Dates are 'YYYY-MM-DD' in the company's time zone.
 *
 * The weekly one goes out on the first work day after the days off, and the
 * monthly one on the month's first work day; a holiday moves either to the
 * next work day. The work day after that is a second chance, once, for a job
 * that didn't run or an email that was refused.
 */

export type ReportKind = "WEEKLY" | "MONTHLY"
/** Both days included. `from` names the report: one a person, a kind and a `from`. */
export type ReportPeriod = { from: string; to: string }
export type DueReport = { kind: ReportKind; period: ReportPeriod }

/** Saturday first, the day after Friday, which settles a tie. */
const FROM_SATURDAY: readonly Weekday[] = [6, 0, 1, 2, 3, 4, 5]

/**
 * The first work day after the days off: after the longest run of them, or
 * the first from Saturday on where runs are as long, so Friday's comes first.
 * Saturday for a company working every day.
 */
export function firstWorkday(workWeek: readonly number[]): Weekday {
    let first: Weekday = 6
    let longest = -1
    for (const day of FROM_SATURDAY) {
        if (!workWeek.includes(day)) continue
        let off = 0
        while (off < 6 && !workWeek.includes((day + 6 - off) % 7)) off++
        if (off > longest) [first, longest] = [day, off]
    }
    return first
}

/**
 * The date the week a date is in started, by the work week in force on each
 * day. Null for the day or more left over where a change of the work week
 * moves its start later: that week is over, and the next hasn't started.
 */
export function weekStart(date: string, weekOn: (date: string) => readonly number[]): string | null {
    for (let back = 0; back < 7; back++) {
        const day = addDays(date, -back)
        if (weekdayOf(day) === firstWorkday(weekOn(day))) return day
    }
    return null
}

/** Whether today is the first or the second work day from `start` on. */
function isDue(start: string, today: string, isDayOff: (date: string) => boolean): boolean {
    if (isDayOff(today)) return false
    let before = 0
    for (let day = start; day < today; day = addDays(day, 1)) if (!isDayOff(day)) before++
    return before < 2
}

/**
 * The reports due today, the weekly one first. The weekly one covers the
 * seven days before its week started, however late a holiday makes it, so a
 * holiday leaves no day out. Only where a change of the work week moves the
 * week's start can a day be left out, or be in two, that once. The monthly
 * one covers the month before.
 */
export function reportsDue(today: string, weekOn: (date: string) => readonly number[], isDayOff: (date: string) => boolean): DueReport[] {
    const due: DueReport[] = []
    const week = weekStart(today, weekOn)
    if (week && isDue(week, today, isDayOff)) due.push({ kind: "WEEKLY", period: { from: addDays(week, -7), to: addDays(week, -1) } })
    const month = `${today.slice(0, 7)}-01`
    if (isDue(month, today, isDayOff)) due.push({ kind: "MONTHLY", period: lastMonth(today) })
    return due
}

/**
 * The week the weekly report is about, on any day: the seven days before the
 * current week started, the same days the one that went out covers. Where a
 * change of the work week leaves a day outside any week, the last one's.
 */
export function lastWeek(today: string, weekOn: (date: string) => readonly number[]): ReportPeriod {
    let start: string | null = null
    for (let back = 0; back < 14 && !start; back++) start = weekStart(addDays(today, -back), weekOn)
    const week = start ?? today
    return { from: addDays(week, -7), to: addDays(week, -1) }
}

/** The month the monthly report is about, on any day: the one before. */
export function lastMonth(today: string): ReportPeriod {
    const to = addDays(`${today.slice(0, 7)}-01`, -1)
    return { from: `${to.slice(0, 7)}-01`, to }
}

/** The fewest rated works for a place in the week's top three; a month's are `RANKED_FROM`. */
export const WEEK_RANKED_FROM = 2
