import { addDays } from "./attendance/calendar"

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
    /** People with days under a suspension nobody has ruled on. */
    pendingDecisions: { userId: string; name: string; undecidedDays: number }[]
    /** Whether the approver has explicitly said they know about the above. */
    acknowledgePending: boolean
    /** Nobody to pay is not an error, but it is worth refusing by accident. */
    includedCount: number
    /**
     * Days of the month, for people on the register, still incomplete or a
     * departure to confirm, once attendance reaches the month's payroll
     * (ATTENDANCE_PLAN.md §6.9, decision 14, PR 276): how many, and whose.
     */
    daysToSettle: WaitingDays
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
 * What waits, as a refusal hands it back: how many and whose, and, from the
 * server, how many of each kind and the first of them (review on PR 276), so
 * the window can show them even when the register read again can't.
 */
export type WaitingDays = {
    count: number
    names: string[]
    taskCheckIns?: import("./services/attendance-payroll").TaskCheckInToSettle[]
    byStatus?: { INCOMPLETE: number; TO_CONFIRM: number }
    days?: { userId: string; name: string; date: string; status: "INCOMPLETE" | "TO_CONFIRM"; firstIn: string | null; lastOut: string | null }[]
}

export type ApprovalRefusal =
    | { code: "ALREADY_APPROVED"; message: string }
    | { code: "CANNOT_COMPUTE"; message: string; names: string[] }
    | { code: "DAYS_TO_SETTLE"; message: string; names: string[]; waiting: WaitingDays }
    | { code: "PENDING_UNACKNOWLEDGED"; message: string; names: string[] }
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

    // Refused, not acknowledged: such a day is charged nothing until somebody
    // settles it, so approving now would pay it as worked, by default rather
    // than by anybody's decision. Before an undecided suspension, which
    // acknowledging doesn't settle.
    if (input.daysToSettle.count > 0) return { ok: false, refusal: settleRefusal(input.daysToSettle) }

    // Acknowledged rather than refused, because the answer is "pay them for now
    // and decide later" and that is a legitimate choice. What is not legitimate
    // is making it without noticing, so it takes a deliberate act.
    if (input.pendingDecisions.length > 0 && !input.acknowledgePending) {
        const names = input.pendingDecisions.map(p => p.name)
        return {
            ok: false,
            refusal: {
                code: "PENDING_UNACKNOWLEDGED",
                message:
                    `${names.length} ${names.length === 1 ? "person has" : "people have"} days under a suspension nobody has ruled on. ` +
                    `They are being paid for those days. Confirm that you know before approving.`,
                names,
            },
        }
    }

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
 * Days of the month still to settle: a punch missing, or a departure to
 * confirm (ATTENDANCE_PLAN.md §6.9, §12.1, PR 276). Also what approval's
 * transaction answers when its own last recompute finds one.
 */
export function settleRefusal(waiting: WaitingDays): ApprovalRefusal {
    const { count, names } = waiting
    return {
        code: "DAYS_TO_SETTLE",
        message: waiting.taskCheckIns?.length
            ? `${count} ${count === 1 ? "day needs" : "days need"} attention before payroll can be approved. Review the task check-ins and settle any outstanding attendance exceptions.`
            : `${count} ${count === 1 ? "day" : "days"} of this month still ${count === 1 ? "waits" : "wait"} on a scan or a decision: a punch missing, or a departure to confirm. ` +
            `Each would be charged nothing, so settle them on attendance's Exceptions screen before approving.`,
        names,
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
