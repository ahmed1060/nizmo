import { addDays } from "./attendance/calendar"
import { requestsWaiting, unreviewedIn, waitingInAll, type SomeWaits } from "./payroll-waits"

/**
 * What has to be true before a month can be frozen.
 *
 * Approval is the point of no return in this system. After it the figures stop
 * being a view and become a record, the month closes to correction, and the
 * next step is money leaving. So the conditions are decided here, in one pure
 * function, where they can be read and tested without a database — rather than
 * as a sequence of early returns inside a transaction nobody reads twice.
 */

export interface ApprovalInput {
    status: "DRAFT" | "APPROVED" | "PAID"
    /** People whose month could not be computed at all. */
    refused: { userId: string; name: string; reason: string }[]
    /** People with days under a suspension nobody has said are deducted or paid. */
    pendingDecisions: { userId: string; name: string; undecidedDays: number }[]
    /** Nobody to pay is not an error, but it is worth refusing by accident. */
    includedCount: number
    /**
     * What of the month, for people on the register, still waits for a
     * decision (LATER_CHANGES_PLAN.md §7.85): days incomplete or a departure to
     * confirm (ATTENDANCE_PLAN.md §6.9, decision 14, PR 276), lateness and
     * absence nobody reviewed, requests, and expenses.
     */
    waiting: Waiting
    /**
     * The month's attendance period's last day, and today, both in the
     * company's calendar (LATER_CHANGES_PLAN.md §7.10, PR 430): approving
     * waits for the period to end.
     */
    period?: { to: string; today: string }
    /** Whether this month's payday, one changed for it included, comes after its period, as it always should. */
    paydayAfterClose?: boolean
}

/**
 * What waits, as a refusal hands it back: how much of each kind, whose days,
 * and, from the server, the first of them (review on PR 276), so the window
 * can show them even when the register read again can't.
 */
export type Waiting = SomeWaits & {
    names: string[]
    taskCheckIns?: import("./services/attendance-payroll").TaskCheckInToSettle[]
    byStatus?: { INCOMPLETE: number; TO_CONFIRM: number }
    days?: { userId: string; name: string; date: string; status: "INCOMPLETE" | "TO_CONFIRM"; firstIn: string | null; lastOut: string | null }[]
}

export type ApprovalRefusal =
    | { code: "ALREADY_APPROVED"; message: string }
    | { code: "CANNOT_COMPUTE"; message: string; names: string[] }
    | { code: "DAYS_TO_SETTLE"; message: string; names: string[]; waiting: Waiting }
    | { code: "SUSPENSION_UNDECIDED"; message: string; names: string[] }
    | { code: "NOBODY_TO_PAY"; message: string }
    | { code: "PERIOD_NOT_OVER"; message: string; from: string }
    | { code: "PAYDAY_BEFORE_CLOSE"; message: string }

export type ApprovalVerdict =
    | { ok: true }
    | { ok: false; refusal: ApprovalRefusal }

/** Why a month whose payday doesn't come after its period isn't approved. */
export const PAYDAY_BEFORE_CLOSE = "This month's payday comes before its payroll closes. Change this month's payday, or payday or when payroll closes in the Payroll settings, first."

export function checkApproval(input: ApprovalInput): ApprovalVerdict {
    if (input.status !== "DRAFT") {
        return {
            ok: false,
            refusal: {
                code: "ALREADY_APPROVED",
                message: "This month has already been approved. Approving again would restate figures that have been issued.",
            },
        }
    }

    // Not before the month's attendance period has ended (LATER_CHANGES_PLAN.md
    // §7.10, PR 430): approving freezes its days, and a day frozen before it
    // was lived is one nobody measures, as Omar's absence on the 30th wasn't.
    if (input.period && input.period.today <= input.period.to) {
        const from = addDays(input.period.to, 1)
        return {
            ok: false,
            refusal: {
                code: "PERIOD_NOT_OVER",
                message: `This month can be approved from ${from}, once its payroll closes. Closing payroll on an earlier day, in the Payroll settings, allows it sooner.`,
                from,
            },
        }
    }

    // Payday comes after the close; one that doesn't would pay the month
    // before it could be approved. Settings saved since refuse it, and the
    // release moved every company onto ones that follow it: this is the net.
    if (input.paydayAfterClose === false) {
        return {
            ok: false,
            refusal: {
                code: "PAYDAY_BEFORE_CLOSE",
                message: PAYDAY_BEFORE_CLOSE,
            },
        }
    }

    // A hard refusal, not something to acknowledge. Somebody whose month cannot
    // be computed is not on the register at all, so approving would pay
    // everybody else and leave them with no payslip and no record of why — a
    // failure that arrives as an absence, which is the kind nobody notices. It
    // is also cheap to fix: give them a salary history and run it again.
    if (input.refused.length > 0) {
        const names = input.refused.map(r => r.name)
        return {
            ok: false,
            refusal: {
                code: "CANNOT_COMPUTE",
                message:
                    `${names.length} ${names.length === 1 ? "person" : "people"} cannot be calculated, so they are not on this register at all. ` +
                    `Approving now would pay everybody else and leave them with nothing and no record of why.`,
                names,
            },
        }
    }

    // Refused: approving decides nothing by itself (LATER_CHANGES_PLAN.md §7.85). A
    // day nobody settled would be paid as worked, and a request nobody
    // answered taken as refused, by default rather than by anybody's decision.
    if (waitingInAll(input.waiting) > 0) return { ok: false, refusal: settleRefusal(input.waiting) }

    // Refused until each is decided (LATER_CHANGES_PLAN.md §7.71). It used to
    // take a tick that said the approver knew they were being paid; the owner
    // wants the choice itself, deducted or paid, before the month is frozen.
    if (input.pendingDecisions.length > 0) return { ok: false, refusal: undecidedRefusal(input.pendingDecisions) }

    if (input.includedCount === 0) {
        return {
            ok: false,
            refusal: {
                code: "NOBODY_TO_PAY",
                message: "There is nobody to pay this month, so there is nothing to approve.",
            },
        }
    }

    return { ok: true }
}

/**
 * People with suspended days nobody has said are deducted or paid
 * (LATER_CHANGES_PLAN.md §7.71). Also what approval's transaction answers
 * when the register it works out last finds one.
 */
export function undecidedRefusal(pending: ApprovalInput["pendingDecisions"]): ApprovalRefusal {
    const names = [...new Set(pending.map(p => p.name))]
    return {
        code: "SUSPENSION_UNDECIDED",
        message: "Some suspended days have no decision yet. Choose whether each person's are deducted from the salary or paid, then approve.",
        names,
    }
}

/**
 * What of the month still waits for a decision (LATER_CHANGES_PLAN.md §7.85;
 * ATTENDANCE_PLAN.md §6.9, §12.1, PR 276). Also what approval's transaction
 * answers when its own last recompute finds some.
 */
export function settleRefusal(waiting: Waiting): ApprovalRefusal {
    const of = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : [])
    const what = [
        ...of(waiting.count ?? 0, "day to settle", "days to settle"),
        ...of(unreviewedIn(waiting.unreviewed), "late arrival, early leave or absence not reviewed", "late arrivals, early leaves and absences not reviewed"),
        ...of(requestsWaiting(waiting.requests) + (waiting.nizmoCheckIns ?? 0), "request not decided", "requests not decided"),
        ...of(waiting.expenses ?? 0, "expense not approved", "expenses not approved"),
    ]
    return {
        code: "DAYS_TO_SETTLE",
        message: `This month still waits for decisions: ${what.join(", ")}. Nothing is approved or rejected by itself, so decide each, then approve.`,
        names: waiting.names,
        waiting,
    }
}

/**
 * Whether an adjustment can still be undone.
 *
 * P6 gave rollback and reversal a period to act on; this is what stops them
 * acting on one that has been paid. Undoing an adjustment decrements the salary
 * record it landed on, and a frozen payslip does not move with it — so the
 * document somebody was issued and the figures behind it would disagree, with
 * nothing to say which is right.
 *
 * A correction to a closed month is a new adjustment in an open one, which is
 * what a reversal is for.
 */
export function canUndoAdjustment(runStatus: "DRAFT" | "APPROVED" | "PAID" | null): boolean {
    return runStatus === null || runStatus === "DRAFT"
}
