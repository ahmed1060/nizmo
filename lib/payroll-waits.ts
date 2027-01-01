/**
 * What a month's payroll waits on before it can be approved (MIGHTY_PLAN.md
 * §7.85): approving decides nothing by itself, so it's refused while anything
 * that could change the month's pay still waits for somebody's decision.
 *
 * Pure, and safe for a client component to import.
 */

/** The kinds of request that wait, each opening the Requests page on it. */
export const WAITING_REQUESTS = ["overtime", "leave", "permissions", "missions", "missing", "checkIns", "phones", "advances"] as const
export type WaitingRequest = typeof WAITING_REQUESTS[number]

/** A calendar month's lateness, early leave and absence nobody reviewed: attendance's Exceptions are by calendar month, which a payroll month can touch two of. */
export type Unreviewed = { year: number; month: number; lateEarly: number; absent: number }

export type MonthWaits = {
    /** Days incomplete, a departure to confirm, or a task check-in to review. */
    count: number
    requests: Record<WaitingRequest, number>
    /** Check-ins flagged because the app couldn't prove itself: Nizmo's team reviews them, and the company's people don't see them. */
    nizmoCheckIns: number
    unreviewed: Unreviewed[]
    /** Expenses not approved yet, where the company pays them back on a payslip. */
    expenses: number
    /** Scans with no employee: said, and nothing waits on them. */
    unmatched: number
}

/** The same with some of it missing, as a refusal or an older server may have it. */
export type SomeWaits = Partial<Omit<MonthWaits, "requests">> & { requests?: Partial<Record<WaitingRequest, number>> }

export const NO_REQUESTS: Record<WaitingRequest, number> = { overtime: 0, leave: 0, permissions: 0, missions: 0, missing: 0, checkIns: 0, phones: 0, advances: 0 }

export const requestsWaiting = (requests: Partial<Record<WaitingRequest, number>> | undefined): number =>
    WAITING_REQUESTS.reduce((sum, kind) => sum + (requests?.[kind] ?? 0), 0)

export const unreviewedIn = (months: readonly Unreviewed[] | undefined): number =>
    (months ?? []).reduce((sum, m) => sum + m.lateEarly + m.absent, 0)

/** Everything an approval waits on, in all; never the scans with no employee, which are only a warning. */
export function waitingInAll(w: SomeWaits): number {
    return (w.count ?? 0) + requestsWaiting(w.requests) + (w.nizmoCheckIns ?? 0) + unreviewedIn(w.unreviewed) + (w.expenses ?? 0)
}
