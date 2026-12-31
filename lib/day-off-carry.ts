/**
 * Carrying what's left of a closed year's day off credit into the year after,
 * by hand (LATER_CHANGES_PLAN.md §7.82), as the dialogs and the server both
 * read it. Nothing is carried by itself: the yearly reset gives the allowance
 * alone.
 */

/** What can be done about someone's last closed year: carrying what was left of it, or taking that back. */
export type DayOffCarryAct = 'carry' | 'undo'

/** Whether days are carried for someone at all: they still work here, and have a balance, which an Admin hasn't. */
export const carriesOver = (person: { status: string; role: string }) => person.status !== 'ARCHIVED' && person.status !== 'DELETED' && person.role !== 'ADMIN'

/** Someone in a closed year's record. */
export type DayOffYearPerson = {
    id: string
    firstName: string
    lastName: string
    firstNameAr: string | null
    lastNameAr: string | null
    status: string
    /** The year's allowance, and the days carried into it from the year before. */
    base: number
    carriedIn: number
    /** Days taken that year, out of the credit and out of salary. */
    credit: number
    salary: number
    /** Left when it ended, and how many of those were carried into the year after. */
    left: number
    carried: number
    /** What's left of their balance now. */
    now: number
    /** The reset never measured this year (lib/leave-reset.ts). */
    estimated: boolean
    /** What the viewer may do about it, if anything. */
    action: DayOffCarryAct | null
}

/** A page of a closed year's record, and the years there are. */
export type DayOffYearList = { years: number[]; year: number | null; people: DayOffYearPerson[]; total: number; page: number; totalPages: number }

/** Which balances the record is narrowed to. */
export const DAY_OFF_YEAR_SHOWS = ['left', 'none', 'carried'] as const
export type DayOffYearShow = typeof DAY_OFF_YEAR_SHOWS[number]
export const isDayOffYearShow = (raw: string): raw is DayOffYearShow => (DAY_OFF_YEAR_SHOWS as readonly string[]).includes(raw)

/** The most people carried for at once. */
export const CARRY_AT_ONCE_MAX = 100

/** Days added or taken as they're kept, to the hundredth: 12.1 and 0.2 make 12.3. */
export const sumDays = (...days: number[]) => Math.round(days.reduce((sum, d) => sum + d, 0) * 100) / 100

/** What a closed year still has for leave in it: what was left, less the days carried out of it. */
export const stillLeft = (closed: { remainingCredit: number; carriedDays: number }) => sumDays(Number(closed.remainingCredit), -Number(closed.carriedDays))

/**
 * What's wrong with a number of days to carry, if anything: 'days' where it
 * isn't one, 'more' where it's more than was left. In whole and half days, as
 * days off are taken, or all that's left, whatever it is.
 */
export function carryProblem(days: number, left: number): 'days' | 'more' | null {
    if (!Number.isFinite(days) || days <= 0) return 'days'
    if (left > 0 && sumDays(days) === sumDays(left)) return null
    if ((days * 2) % 1 !== 0) return 'days'
    return days > left ? 'more' : null
}

/** How many of someone's days to carry, up to this many each; all of them without a limit. */
export const upTo = (left: number, limit: number | null) => (limit === null ? left : Math.min(left, limit))
