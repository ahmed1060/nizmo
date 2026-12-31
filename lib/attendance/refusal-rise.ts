/**
 * When refused check-ins count as a sudden rise (ATTENDANCE_PLAN.md §13.4):
 * the product owner's rule of 31 December 2026. All three, so that one
 * person trying again and again raises nothing, and neither does a company
 * where a few are refused every day.
 */
export const RISE = {
    /** Counted over this long, up to now. */
    windowMs: 24 * 3_600_000,
    /** At least this many refused... */
    refused: 10,
    /** ...of at least this many employees... */
    people: 3,
    /** ...and at least this many times what the company usually has in a day... */
    times: 3,
    /** ...worked out over this many days before. */
    usualDays: 30,
} as const

const DAY_MS = 86_400_000

/**
 * Refused for what is ordinary, and says nothing of an attack or a broken
 * app: the month's payroll is approved, so nobody can check in to it.
 */
export const NOT_A_SIGN = "MONTH_LOCKED"

/**
 * What a company usually has refused in a day, from those of the days before
 * `from`. Over the days it has had the app, where that's fewer: a company in
 * its first week would otherwise seem to have next to none.
 */
export function usualPerDay(refusedBefore: number, from: Date, firstUsed: Date | null): number {
    const had = firstUsed ? (from.getTime() - firstUsed.getTime()) / DAY_MS : RISE.usualDays
    return refusedBefore / Math.min(RISE.usualDays, Math.max(1, had))
}

export const isRise = (now: { refused: number; people: number }, usual: number): boolean =>
    now.refused >= RISE.refused && now.people >= RISE.people && now.refused >= RISE.times * usual
