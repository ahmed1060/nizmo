import { calendarParts, offsetMsIn } from "@/lib/time"

/**
 * Extending a deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1; DESIGN.md,
 * Extending an obligation's deadline). The deadline as set stays; an
 * extension is kept beside it and is the date that counts for overdue and the
 * lock. It may be extended once that date has passed, while it's Pending or In
 * progress, by whole days on the company's clock, from today at the deadline's
 * own time of day. No database here: the service and the page read it alike.
 */

export const EXTEND_DAYS_MAX = 30
export const EXTEND_REASON_MAX = 500
/** Still being worked on: neither handed in nor decided. */
export const OPEN_WORK: ("PENDING" | "IN_PROGRESS")[] = ["PENDING", "IN_PROGRESS"]

type Dated = { deadline: Date | string; extendedTo?: Date | string | null }

const isOpen = (status: string) => (OPEN_WORK as string[]).includes(status)

/** The extension once there is one, else the deadline. */
export function countingDeadline(item: Dated): Date {
    return new Date(item.extendedTo ?? item.deadline)
}

/** Past the date that counts, and still being worked on. */
export function mayExtend(item: Dated & { status: string }, now: Date = new Date()): boolean {
    return isOpen(item.status) && countingDeadline(item).getTime() <= now.getTime()
}

/** Whole days from 1 to 30, or null. */
export function extendDaysOf(raw: unknown): number | null {
    const days = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw
    return typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= EXTEND_DAYS_MAX ? days : null
}

/** A request for more time's reason: trimmed, from 1 to 500 characters, or null (§7.34, 34b-1). */
export function moreTimeReasonOf(raw: unknown): string | null {
    const reason = typeof raw === "string" ? raw.trim() : ""
    return reason.length >= 1 && reason.length <= EXTEND_REASON_MAX ? reason : null
}

/**
 * Days to redo one rejected past the date that counts (34a-3): none, when
 * not given, keeps it rejected; else whole days from 1 to 30. Null when
 * they're neither.
 */
export function redoDaysOf(raw: unknown): { days: number | null } | null {
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return { days: null }
    const days = extendDaysOf(raw)
    return days === null ? null : { days }
}

/** Handed in, or decided since: its hand-in is shown (34a-3). Rejected or back to work, it isn't. */
export const HANDED_OR_DECIDED = ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED"]

/**
 * Handed in after the deadline as set, an extension's days or not (34a-3).
 * Work handed in before its hand-in was kept has none, and isn't late.
 */
export function handedInLate(item: Dated & { handedInAt?: Date | string | null }): boolean {
    return !!item.handedInAt && new Date(item.handedInAt).getTime() > new Date(item.deadline).getTime()
}

/**
 * Today on the company's clock, at the time of day of the date that counts,
 * plus the days: the time stays, and a deadline weeks past still gets the days.
 */
export function extendedDeadline(item: Dated, days: number, timeZone: string, now: Date = new Date()): Date {
    const from = countingDeadline(item)
    const at = calendarParts(from, timeZone)
    const today = calendarParts(now, timeZone)
    // Seconds aren't in a wall clock's parts; an instant's are the same in every zone.
    const wall = Date.UTC(today.year, today.month - 1, today.day + days, at.hour, at.minute, from.getUTCSeconds())
    // Wall time to an instant, by the offset in effect then (DST moves it).
    const guess = wall - offsetMsIn(new Date(wall), timeZone)
    return new Date(wall - offsetMsIn(new Date(guess), timeZone))
}

/** Where the date that counts is before `now`: for a query on tasks or obligations. */
export function pastCounting(now: Date) {
    return { OR: [{ extendedTo: null, deadline: { lt: now } }, { extendedTo: { lt: now } }] }
}

/** The Tasks and Obligations lists' status filter for what's overdue, which is no status of its own. */
export const OVERDUE = "OVERDUE"

/**
 * Overdue: past the date that counts, and still being worked on. Handed in
 * or decided, it isn't. `now` is a time in milliseconds, as the lists' pages
 * send it.
 */
export function isOverdue(item: Dated & { status: string }, now: number): boolean {
    return isOpen(item.status) && countingDeadline(item).getTime() < now
}

/** Where a task or an obligation is overdue, as isOverdue says: for a query. */
export function overdueWork(now: Date) {
    return { status: { in: OPEN_WORK }, ...pastCounting(now) }
}

/** Where the date that counts is from `from` up to, not on, `to`. */
export function countingWithin(from: Date, to: Date) {
    return { OR: [{ extendedTo: null, deadline: { gte: from, lt: to } }, { extendedTo: { gte: from, lt: to } }] }
}

/** Nearest date that counts first. */
export function byCountingDeadline<T extends Dated>(items: T[]): T[] {
    return [...items].sort((a, b) => countingDeadline(a).getTime() - countingDeadline(b).getTime())
}
