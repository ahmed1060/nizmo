import { calendarParts } from "@/lib/time"
import { dayRange, parseDay } from "@/lib/day-range"

/**
 * The period someone's performance is worked out over (LATER_CHANGES_PLAN.md
 * §7.72), picked on Home's top performers, the Employees list and a person's
 * page. Kept as one word, in an address and in what the server is asked: a
 * name below, or two days, "2026-12-01..2026-12-20", for a custom one.
 */

/** The named ones, in the order the owner asked for them; a custom one is offered before them. */
export const APPRAISAL_PERIODS = ["last_month", "month", "last_year", "year", "all"] as const
export type NamedPeriod = (typeof APPRAISAL_PERIODS)[number]

/** What every screen opens on, and what an address leaves out. */
export const OPENING_PERIOD: NamedPeriod = "month"

export const isNamedPeriod = (value: string | null | undefined): value is NamedPeriod => APPRAISAL_PERIODS.some(p => p === value)

/** A custom period's first and last days, in order; null for anything else. */
export function customDays(value: string | null | undefined): { from: string; to: string } | null {
    const [from, to, more] = (value ?? "").split("..")
    if (more !== undefined || !parseDay(from) || !parseDay(to) || from > to) return null
    return { from, to }
}

/** A custom period from two days, whichever was picked first. */
export const customPeriod = (a: string, b: string) => a <= b ? `${a}..${b}` : `${b}..${a}`

/** Whether an address or a request asks for a period there is. */
export const isPeriod = (value: string | null | undefined): value is string => isNamedPeriod(value) || customDays(value) !== null

/** Whether a list's filter asks for a period: any but the whole of it, which filters nothing. */
export const isFilterPeriod = (value: string | null | undefined): value is string => value !== "all" && isPeriod(value)

const dayOf = (year: number, month: number, day: number) =>
    `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`

/** The period's first and last days on a calendar where today is `today`; null for all of it. */
export function periodDays(value: string, today: { year: number; month: number }): { from: string; to: string } | null {
    const custom = customDays(value)
    if (custom) return custom
    if (value === "all") return null
    if (value === "year" || value === "last_year") {
        const year = value === "year" ? today.year : today.year - 1
        return { from: dayOf(year, 1, 1), to: dayOf(year, 12, 31) }
    }
    const back = value === "last_month" ? 1 : 0
    const first = new Date(Date.UTC(today.year, today.month - 1 - back, 1))
    const last = new Date(Date.UTC(today.year, today.month - back, 0))
    return {
        from: dayOf(first.getUTCFullYear(), first.getUTCMonth() + 1, 1),
        to: dayOf(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate()),
    }
}

/** The period as instants where the company is, up to but not including `lt`; null for all of it. */
export function periodRange(value: string, now: Date, timeZone: string): { gte: Date; lt: Date } | null {
    const days = periodDays(value, calendarParts(now, timeZone))
    const range = days && dayRange(days.from, days.to, timeZone)
    if (!range?.gte || !range.lte) return null
    return { gte: range.gte, lt: new Date(range.lte.getTime() + 1) }
}

/** A link that opens on the same period, which its address leaves out where it's the one it would open on. */
export function withPeriod(href: string, period: string): string {
    return period === OPENING_PERIOD ? href : `${href}${href.includes("?") ? "&" : "?"}period=${encodeURIComponent(period)}`
}
