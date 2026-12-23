import { allDates, isFriday, workDates } from "./day-off-range"

/**
 * Leave taken out of salary, by the months its days fall in
 * (LATER_CHANGES_PLAN.md §7.68): December's days come out of December's
 * salary and January's out of January's, whenever it's approved.
 *
 * Pure, in dates ("YYYY-MM-DD") and payroll months ("YYYY-MM");
 * lib/services/day-off-salary.ts reads which month each day belongs to.
 */

/** The first and last day of leave, or of a month's part of it. */
export type LeaveSpan = { from: string; to: string }

/**
 * The days leave is counted by: its work days, as approving suggests them
 * (`workDays`), or, where it has none, a Friday's own, every day of it.
 */
export function countedDates(date: string, endDate?: string | null): string[] {
    const work = workDates(date, endDate)
    return work.length > 0 ? work : allDates(date, endDate)
}

/**
 * An amount of days shared by weight, adding up to exactly the amount. In
 * halves where the amount is, as days off are taken, otherwise in
 * hundredths, as they're kept. What doesn't divide goes to the largest
 * remainders, the earlier first.
 *
 * Whoever approves leave types the days to deduct, which may not be its work
 * days: ten days approved as five, seven in December and three in January,
 * are 3.5 and 1.5.
 */
export function splitDays(amount: number, weights: readonly number[]): number[] {
    const perDay = Number.isInteger(amount * 2) ? 2 : 100
    const units = Math.round(amount * perDay)
    const total = weights.reduce((sum, w) => sum + w, 0)
    if (total <= 0) return weights.map((_, i) => (i === 0 ? units / perDay : 0))
    const shares = weights.map(w => Math.floor((units * w) / total))
    let left = units - shares.reduce((sum, s) => sum + s, 0)
    const byRemainder = weights.map((w, i) => ({ i, rest: (units * w) % total })).sort((a, b) => b.rest - a.rest || a.i - b.i)
    for (const { i } of byRemainder) {
        if (left <= 0) break
        shares[i]++
        left--
    }
    return shares.map(s => s / perDay)
}

/**
 * How much of a month's deduction for leave is for the dates kept, of the
 * dates it's for (LATER_CHANGES_PLAN.md §7.69), counted by its work days. In
 * halves where the amount is, as `splitDays`. Each date always has the same
 * part, so what one settlement took and what a payslip takes after it add up
 * to the amount, however the dates are divided between them.
 */
export function daysOn(amount: number, dates: readonly string[], keep: (date: string) => boolean): number {
    const work = dates.filter(d => !isFriday(d))
    const counted = work.length > 0 ? work : dates
    const perDay = Number.isInteger(amount * 2) ? 2 : 100
    const units = Math.round(amount * perDay)
    const upTo = (n: number) => Math.round((units * n) / counted.length)
    let kept = 0
    counted.forEach((d, i) => { if (keep(d)) kept += upTo(i + 1) - upTo(i) })
    return kept / perDay
}

/** An amount of days shared over the months the dates fall in, by how many fall in each; months that get none left out. */
export function splitByMonth(amount: number, dates: readonly string[], monthOf: (date: string) => string): { month: string; days: number }[] {
    const count = new Map<string, number>()
    for (const d of dates) count.set(monthOf(d), (count.get(monthOf(d)) ?? 0) + 1)
    const months = [...count.keys()].sort()
    const shares = splitDays(amount, months.map(m => count.get(m)!))
    return months.map((month, i) => ({ month, days: shares[i] })).filter(s => s.days > 0)
}

/**
 * Which of leave's days each month's deduction is for, of the months it was
 * deducted in: a day's own month, or where that has no deduction, the next
 * that has, as a month already approved leaves its days to the one after,
 * or else the last. So one deducted whole in one month is for all its days.
 */
export function datesByDeduction(dates: readonly string[], monthOf: (date: string) => string, deductedIn: readonly string[]): Map<string, string[]> {
    const months = [...new Set(deductedIn)].sort()
    const out = new Map<string, string[]>(months.map(m => [m, []]))
    if (months.length === 0) return out
    for (const d of dates) out.get(months.find(m => m >= monthOf(d)) ?? months[months.length - 1])!.push(d)
    return out
}
