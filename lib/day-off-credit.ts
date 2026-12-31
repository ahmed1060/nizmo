import { countedDates, splitByMonth } from "./day-off-months"

/**
 * Day off credit used this year: the year's allowance less what's left.
 *
 * One answer for every screen. The dashboard used to add up the days of every
 * approved request ever made, so it counted days taken out of salary, which
 * never touch the credit, and every year before the last reset; the Day Off
 * page said something else for the same person.
 */
export function usedDayOffCredit(base: number | null | undefined, remaining: number | null | undefined): number {
    return Math.max(0, (base ?? 0) - (remaining ?? 0))
}

/**
 * Days taken from the credit, by the year each day falls in: leave from 31
 * December to 16 January is one day of the old year's credit and thirteen of
 * the new one's. Shared over its work days, as leave taken out of salary is
 * shared over its months (lib/day-off-months.ts).
 */
export function creditByYear(leave: { date: Date | string; endDate?: Date | string | null }, days: number): { year: number; days: number }[] {
    const iso = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
    const dates = countedDates(iso(leave.date), leave.endDate ? iso(leave.endDate) : null)
    const yearOf = (d: string) => d.slice(0, 4)
    // All in one year, it's exactly the days taken, whatever fraction they are.
    if (dates.every(d => yearOf(d) === yearOf(dates[0]))) return days > 0 ? [{ year: Number(yearOf(dates[0])), days }] : []
    return splitByMonth(days, dates, yearOf).map(({ month, days }) => ({ year: Number(month), days }))
}

/**
 * What changing a leave's days does to each balance: more days taken, or
 * fewer, from each closed year's own, or from this year's (null), which holds
 * every day not in a closed year. A balance it leaves as it was isn't there.
 */
export function creditMoves(leave: Parameters<typeof creditByYear>[0], from: number, to: number, closed: ReadonlySet<number>): { year: number | null; days: number }[] {
    const more = new Map<number | null, number>()
    for (const [days, sign] of [[to, 1], [from, -1]]) {
        for (const share of creditByYear(leave, days)) {
            const year = closed.has(share.year) ? share.year : null
            more.set(year, (more.get(year) ?? 0) + sign * share.days)
        }
    }
    return [...more].map(([year, days]) => ({ year, days: Math.round(days * 100) / 100 })).filter(m => m.days !== 0)
}
