import type { ClientName } from "@/lib/client-list"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"
import { mayRecordClientExpenses } from "@/lib/client-expenses"

/**
 * Recurring client fees (LATER_CHANGES_PLAN.md §7.61): a fee charged to a
 * client on a schedule, approved once as it's made, then added to the
 * client's expenses on its day by itself. Pure, so the dialog and the server
 * count the same days.
 */

/** Months between additions: once, monthly, every three, every six, yearly. */
export const FEE_FREQUENCIES = [0, 1, 3, 6, 12] as const
export type FeeFrequency = typeof FEE_FREQUENCIES[number]

/** 1 to 28, so the day is in every month (the owner, 17 December). */
export const FEE_LAST_DAY = 28

export function feeFrequencyOf(raw: unknown): FeeFrequency | null {
    const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw
    return (FEE_FREQUENCIES as readonly unknown[]).includes(n) ? n as FeeFrequency : null
}

export function feeDayOf(raw: unknown): number | null {
    const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw
    return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= FEE_LAST_DAY ? n : null
}

/** Approve a recurring fee's schedule, a permission of its own (§7.61). */
export function mayApproveClientFees(actor: Actor) {
    return canCompanyWide(actor, "client_fees.approve")
}

/** Make, change and pause one: whoever records client expenses, or approves fees. */
export function mayKeepClientFees(actor: Actor) {
    return mayRecordClientExpenses(actor) || mayApproveClientFees(actor)
}

const pad = (n: number) => String(n).padStart(2, "0")

/** The first of the month `months` after the one `day` is in, as YYYY-MM-01. */
export function monthAfter(day: string, months: number): string {
    const [y, m] = day.split("-").map(Number)
    const index = y * 12 + (m - 1) + months
    return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`
}

/** That month's `dayOfMonth`, as YYYY-MM-DD. */
export function onDay(month: string, dayOfMonth: number): string {
    return `${month.slice(0, 7)}-${pad(dayOfMonth)}`
}

/** The month a schedule starts in: this one, or the next. */
export function startMonthOf(today: string, start: "current" | "next"): string {
    return monthAfter(today, start === "next" ? 1 : 0)
}

/** The addition after one, or none for a fee added once. */
export function dueAfter(posted: string, everyMonths: number, dayOfMonth: number): string | null {
    return everyMonths === 0 ? null : onDay(monthAfter(posted, everyMonths), dayOfMonth)
}

/** The first addition on or after `today`, stepping from `due`, for a schedule resumed (no backfill). */
export function dueFrom(due: string, today: string, everyMonths: number, dayOfMonth: number): string | null {
    let next: string | null = onDay(due, dayOfMonth)
    for (let i = 0; next && next < today && i < 1200; i++) next = dueAfter(next, everyMonths, dayOfMonth)
    return next && next >= today ? next : null
}

/** The next additions, for the line under the dialog: the first and up to `count` more. */
export function feeDays(today: string, start: "current" | "next", everyMonths: number, dayOfMonth: number, count = 2): string[] {
    const first = onDay(startMonthOf(today, start), dayOfMonth)
    const days = [first]
    for (let next = dueAfter(first, everyMonths, dayOfMonth); next && days.length <= count; next = dueAfter(next, everyMonths, dayOfMonth)) days.push(next)
    return days
}

export const CLIENT_FEE_STATUSES = ["active", "pending", "paused", "rejected", "stopped", "done"] as const
export type ClientFeeStatus = typeof CLIENT_FEE_STATUSES[number]

export function clientFeeStatus(row: {
    approvedAt: Date | string | null; rejectedAt: Date | string | null; pausedAt: Date | string | null
    stoppedAt: Date | string | null; nextDueOn: Date | string | null
}): ClientFeeStatus {
    if (row.stoppedAt) return "stopped"
    if (row.rejectedAt) return "rejected"
    if (!row.approvedAt) return "pending"
    if (!row.nextDueOn) return "done"
    return row.pausedAt ? "paused" : "active"
}

export type ClientFeeRow = {
    id: string
    client: ClientName & { id: string }
    purpose: string
    nameEntryId: string | null
    amount: string
    everyMonths: FeeFrequency
    dayOfMonth: number
    nextDueOn: string | null
    status: ClientFeeStatus
    updatedAt: string
    mayEdit: boolean
    mayPause: boolean
    mayResume: boolean
    mayApprove: boolean
    mayReject: boolean
    /** Whoever may delete others' before approval, while it's pending and has added nothing (§7.66). */
    mayDelete: boolean
}

/**
 * The fees waiting for approval, as Home counts them for whoever approves
 * them: an archived client's isn't approved until the client is back, so it's
 * left out. Whoever can't approve has every one still pending.
 */
export function feesWaiting(fees: Pick<ClientFeeList, "rows" | "approves">): ClientFeeRow[] {
    return fees.rows.filter(row => fees.approves ? row.mayApprove : row.status === "pending")
}

export type ClientFeeList = { rows: ClientFeeRow[]; approves: boolean; today: string; clients: (ClientName & { id: string })[] }
