import { suspensionsIn, suspensionSpans, type DayRange, type EmploymentEventRow } from "./employment"
import { allDates } from "./day-off-range"
import { countedDates, splitDays, type LeaveSpan } from "./day-off-months"
import { monthKeyOf, nextMonth } from "./payroll-period"
import { calendarDateStr, calendarMonth, DEFAULT_TIME_ZONE, startOfMonthIn } from "./time"

/**
 * Whether the days someone was suspended come out of their pay, asked as the
 * suspension is lifted (LATER_CHANGES_PLAN.md §7.69). Until it was, nobody
 * was ever asked, so every such day stayed undecided, and was paid.
 *
 * Pure: lib/services/employment.service.ts reads what it needs and keeps the
 * answer, on the event that lifts the suspension.
 */

/** What lifting a suspension asks about. */
export interface SuspensionQuestion {
    /** The day it began, "YYYY-MM-DD", in the company's calendar. */
    from: string
    /** Its whole days, as payroll counts them, in months still open: what the answer decides. */
    days: number
    /** And in months whose payroll is approved, which stay paid. */
    paidDays: number
    /** And those already decided for their month, on the Payroll page (§7.71), which stay as they were decided. */
    decidedDays: number
}

/** The answer, with the number of days it was given for, so one given for another number is asked again. */
export interface SuspensionAnswer {
    deduct: boolean
    days: number
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

const daysIn = (ranges: DayRange[]) => ranges.reduce((sum, d) => sum + d.toDay - d.fromDay + 1, 0)

/** The months from one instant's to another's, both among them. */
function monthsThrough(from: Date, to: Date, timeZone: string): { year: number; month: number }[] {
    const last = calendarMonth(to, timeZone)
    const out: { year: number; month: number }[] = []
    for (let m = calendarMonth(from, timeZone); monthKeyOf(m.year, m.month) <= monthKeyOf(last.year, last.month); m = nextMonth(m.year, m.month)) out.push(m)
    return out
}

/** The months a suspension still open at `now` touches, "YYYY-MM"; none where there isn't one. */
export function openSuspensionMonths(events: EmploymentEventRow[], now: Date, timeZone: string = DEFAULT_TIME_ZONE): string[] {
    const open = suspensionSpans(events).find(s => s.to === null && s.from.getTime() <= now.getTime())
    return open ? monthsThrough(open.from, now, timeZone).map(m => monthKeyOf(m.year, m.month)) : []
}

/**
 * What to ask as a suspension is lifted at `now`, or null where the answer
 * would change nothing: none is open, or no whole day of it is in a month
 * still open. `approvedThrough` is the latest month whose payroll is
 * approved or paid, "YYYY-MM": its days, and those before it, were paid.
 *
 * The days are payroll's own count, of the month as it would be with the
 * suspension lifted, so what's asked is what a payslip takes. Those decided
 * for their month already (§7.71) aren't asked about again.
 */
export function suspensionQuestion(
    events: EmploymentEventRow[], now: Date, approvedThrough: string | null, timeZone: string = DEFAULT_TIME_ZONE,
): SuspensionQuestion | null {
    const open = suspensionSpans(events).find(s => s.to === null && s.from.getTime() <= now.getTime())
    if (!open) return null
    const lifted: EmploymentEventRow[] = [...events, { type: "UNSUSPENDED", effectiveFrom: now, deductSuspension: null, createdAt: now }]
    let days = 0, paidDays = 0, decidedDays = 0
    for (const { year, month } of monthsThrough(open.from, now, timeZone)) {
        const its = suspensionsIn(lifted, year, month, timeZone).find(s => s.span.from.getTime() === open.from.getTime())
        if (!its) continue
        if (its.deduct !== null) decidedDays += daysIn(its.days)
        else if (approvedThrough !== null && monthKeyOf(year, month) <= approvedThrough) paidDays += daysIn(its.days)
        else days += daysIn(its.days)
    }
    return days > 0 ? { from: calendarDateStr(open.from, timeZone), days, paidDays, decidedDays } : null
}

/**
 * Where to say "paid" as a suspension is lifted with its days deducted: an
 * instant in each month whose payroll is approved that nobody decided. Its
 * payslips paid those days, so its record says so, whatever's answered now.
 */
export function approvedUndecided(events: EmploymentEventRow[], now: Date, approvedThrough: string | null, timeZone: string = DEFAULT_TIME_ZONE): Date[] {
    const open = suspensionSpans(events).find(s => s.to === null && s.from.getTime() <= now.getTime())
    if (!open || approvedThrough === null) return []
    return monthsThrough(open.from, now, timeZone)
        .filter(({ year, month }) => monthKeyOf(year, month) <= approvedThrough
            && suspensionsIn(events, year, month, timeZone).some(s => s.span.to === null && s.deduct === null))
        .map(({ year, month }) => markInstant(open.from, year, month, timeZone))
}

/** Where a month's decision about a suspension goes: the month's start, or the suspension's where that's later. */
function markInstant(from: Date, year: number, month: number, timeZone: string): Date {
    const start = startOfMonthIn(new Date(Date.UTC(year, month - 1, 1, 12)), timeZone)
    return from.getTime() > start.getTime() ? from : start
}

/** What a month's suspended days come to, and what deciding them now would cover. */
export interface SuspendedMonth {
    undecided: number
    deducted: number
    paid: number
    /** Days a decision covers: those nobody decided, or, where there are none, all of them, to change it. */
    days: number
    /** Where the decision goes, for each suspension it covers. */
    marks: Date[]
}

/**
 * A month's suspended days, as payroll counts them, for deciding them on the
 * Payroll page (LATER_CHANGES_PLAN.md §7.71). Null where there are none.
 *
 * `settledTo` is the last working day, in the month, of a contract whose final
 * settlement is made: the suspensions up to it are as the settlement took
 * them, and nothing decides them now.
 */
export function suspendedMonth(
    events: EmploymentEventRow[], year: number, month: number, timeZone: string = DEFAULT_TIME_ZONE, settledTo = 0,
): SuspendedMonth | null {
    const all = suspensionsIn(events, year, month, timeZone).filter(s => s.days.some(d => d.toDay > settledTo))
    if (all.length === 0) return null
    const count = (list: typeof all) => daysIn(list.flatMap(s => s.days))
    const waiting = all.filter(s => s.deduct === null)
    const covered = waiting.length > 0 ? waiting : all
    return {
        undecided: count(waiting),
        deducted: count(all.filter(s => s.deduct === true)),
        paid: count(all.filter(s => s.deduct === false)),
        days: count(covered),
        marks: covered.map(s => markInstant(s.span.from, year, month, timeZone)),
    }
}

/** Whether a date is a whole day of a suspension taken out of pay, by the rule payroll counts them by. */
export function deductedDateReader(events: EmploymentEventRow[], timeZone: string = DEFAULT_TIME_ZONE): (date: string) => boolean {
    const byMonth = new Map<string, Set<number>>()
    const none = !suspensionSpans(events).some(s => s.deduct === true || s.decisions?.some(d => d.deduct))
    return date => {
        if (none) return false
        const key = date.slice(0, 7)
        let days = byMonth.get(key)
        if (!days) {
            days = new Set()
            for (const s of suspensionsIn(events, Number(key.slice(0, 4)), Number(key.slice(5, 7)), timeZone)) {
                if (s.deduct === true) for (const { fromDay, toDay } of s.days) for (let day = fromDay; day <= toDay; day++) days.add(day)
            }
            byMonth.set(key, days)
        }
        return days.has(Number(date.slice(8, 10)))
    }
}

/**
 * Leave taken out of salary, without its days that a suspension already took
 * out of pay: each day comes out once. What's left of the days deducted is
 * shared by its work days, as they're shared over its months (§7.68), and
 * the days it says it's for are those left. Null where none is.
 */
export function leaveApartFromSuspension(days: number, leave: LeaveSpan, deducted: (date: string) => boolean): { days: number; leave: LeaveSpan } | null {
    if (!allDates(leave.from, leave.to).some(deducted)) return { days, leave }
    const counted = countedDates(leave.from, leave.to)
    const left = counted.filter(d => !deducted(d))
    if (left.length === 0) return null
    const [kept] = splitDays(days, [left.length, counted.length - left.length])
    return kept > 0 ? { days: kept, leave: { from: left[0], to: left[left.length - 1] } } : null
}

/** The question in a refusal of lifting a suspension, or null where it's refused for something else. */
export function askedSuspension(body: { code?: unknown; details?: unknown } | null | undefined): SuspensionQuestion | null {
    if (body?.code !== "SUSPENSION_PAY_UNANSWERED") return null
    const asked = (body.details as { suspension?: Partial<SuspensionQuestion> } | null | undefined)?.suspension
    return asked && DAY.test(String(asked.from)) && typeof asked.days === "number" && typeof asked.paidDays === "number"
        ? { from: String(asked.from), days: asked.days, paidDays: asked.paidDays, decidedDays: asked.decidedDays ?? 0 }
        : null
}
