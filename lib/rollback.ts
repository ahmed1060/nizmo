/**
 * Rolling back an act from its own entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66), as the page and the server both read it.
 */

/** The acts that can be rolled back. Any other has no button. */
export const ROLLBACK_ACTIONS = [
    "APPROVE_EXPENSE", "REJECT_EXPENSE", "APPROVE_CLIENT_EXPENSE",
    "COLLECT_CHARGES", "COLLECT_CLIENT_EXPENSE", "ISSUE_CLIENT_STATEMENT", "APPROVE_CLIENT_STATEMENT",
    "REVIEW_TASK", "RATE_TASK", "UPDATE_OBLIGATION", "RATE_OBLIGATION",
    "ADD_BONUS", "ADD_DEDUCTION", "ADD_ATTENDANCE_PUNCH", "IMPORT_ATTENDANCE_PUNCHES",
    "PAY_EXPENSE", "GIVE_CASH_ADVANCE", "RETURN_CASH_ADVANCE", "CORRECT_CASH_ADVANCE", "SETTLE_CASH_ADVANCE", "MOVE_CASH_ADVANCE",
    "TOP_UP_CASH_ACCOUNT", "ADJUST_CASH_ACCOUNT",
    "APPROVE_DAY_OFF_REQUEST", "REJECT_DAY_OFF_REQUEST", "REEVALUATE_DAY_OFF_REQUEST",
    "APPROVE_SALARY_ADVANCE", "REJECT_SALARY_ADVANCE", "SETTLE_SALARY_ADVANCE", "MOVE_SALARY_ADVANCE_INSTALLMENT", "WAIVE_DEBT",
    "TRANSFER_TASK", "UPDATE_USER", "UPDATE_COMPANY", "UPDATE_SALARY_ADVANCE_POLICY",
    "APPROVE_PAYROLL", "MARK_PAYROLL_PAID",
] as const
export type RollbackAction = typeof ROLLBACK_ACTIONS[number]
export const isRollbackAction = (action: string): action is RollbackAction => (ROLLBACK_ACTIONS as readonly string[]).includes(action)

/**
 * Why one of those can't be, as its item stands. Any item: it's gone, or it
 * isn't as the act left it. An expense: it was paid back, it's on a payslip or
 * in a final settlement, or it's on a statement the client has. A statement:
 * it was approved since, there's a later one, or something on it was
 * collected. A task: its costs were paid, it was rated since, or the tasks it's
 * with are finished. A bonus, a deduction or a punch: its month is paid.
 * Custody: they no longer hold enough of it, they've left, or the company
 * doesn't use it any more. Leave: they've other leave or a mission on its
 * days, their balance doesn't cover them again, or it was renewed for a new
 * year. A salary advance: an installment of it was taken, or they've another
 * open where each may have one. A task's transfer: who it went to has worked on
 * it, someone it goes back to can't be given tasks now, or the
 * custody passed on with it can't go back by itself. A month's payroll (§7.85):
 * it's marked paid, a later month is approved, its payslips were sent, a final
 * settlement counted it, a debt or a salary advance it took from has changed,
 * someone whose advance it finished has another open where each may have one,
 * a difference in its attendance was settled by hand, or its scans are too old
 * to be worked out again.
 */
export const ROLLBACK_CLOSED = [
    "GONE", "CHANGED", "PAID", "PAYSLIP", "SETTLEMENT", "ISSUED",
    "STATEMENT_APPROVED", "STATEMENT_LATER", "STATEMENT_COLLECTED",
    "COSTS_PAID", "RATED", "GROUP_FINISHED", "MONTH_PAID",
    "SPENT", "LEFT", "CUSTODY_OFF",
    "OVERLAPS", "NO_CREDIT", "CREDIT_RENEWED", "INSTALLMENT_TAKEN", "ADVANCE_OPEN", "WORKED", "UNASSIGNABLE", "CUSTODY_PASSED",
    "PAYROLL_PAID", "PAYROLL_LATER", "PAYROLL_SENT", "PAYROLL_SETTLED", "PAYROLL_MOVED", "PAYROLL_ADVANCE", "PAYROLL_DIFFERENCE", "PAYROLL_SCANS",
] as const
export type RollbackClosed = typeof ROLLBACK_CLOSED[number]

/** An entry's rollback: it can be done, it can't and why, or it was, when and by whom. */
export type RollbackState = { state: "open" } | { state: "closed"; why: RollbackClosed } | { state: "done"; at: string; by: string | null }

/** What will happen, by the words the dialog says it in: an act decided one of two ways has one for each. */
export const ROLLBACK_WILL = [
    "APPROVE_EXPENSE", "REJECT_EXPENSE", "APPROVE_CLIENT_EXPENSE",
    "COLLECT_CHARGES", "COLLECT_CLIENT_EXPENSE", "ISSUE_CLIENT_STATEMENT", "APPROVE_CLIENT_STATEMENT",
    "APPROVE_TASK", "REJECT_TASK", "RATE_TASK", "APPROVE_OBLIGATION", "REJECT_OBLIGATION", "RATE_OBLIGATION",
    "ADD_BONUS", "ADD_DEDUCTION", "ADD_ATTENDANCE_PUNCH", "IMPORT_ATTENDANCE_PUNCHES",
    "PAY_EXPENSE", "PAY_EXPENSE_PAYSLIP", "PAY_TASK_COST", "GIVE_CASH_ADVANCE", "RETURN_CASH_ADVANCE", "CORRECT_CASH_ADVANCE", "SETTLE_CASH_ADVANCE", "MOVE_CASH_ADVANCE",
    "TOP_UP_CASH_ACCOUNT", "ADJUST_CASH_ACCOUNT",
    "APPROVE_DAY_OFF_REQUEST", "REJECT_DAY_OFF_REQUEST", "REEVALUATE_DAY_OFF_REQUEST",
    "APPROVE_SALARY_ADVANCE", "REJECT_SALARY_ADVANCE", "SETTLE_SALARY_ADVANCE", "MOVE_SALARY_ADVANCE_INSTALLMENT", "WAIVE_DEBT",
    "TRANSFER_TASK", "TRANSFER_TASK_ADDED", "UPDATE_SALARY", "UPDATE_COMPANY", "UPDATE_SALARY_ADVANCE_POLICY",
    "APPROVE_PAYROLL", "MARK_PAYROLL_PAID",
] as const
export type RollbackWill = typeof ROLLBACK_WILL[number]

/** What goes back with a month's payroll, each a line of its own in the dialog, with how many (§7.85). */
export const ROLLBACK_BACK = [
    "PAYSLIPS", "INSTALLMENTS", "DEBTS", "DEBTS_LEFT", "EXPENSES", "SETTLEMENTS", "DAYS", "OVERTIME", "SETTLEMENTS_PAID", "EXPENSES_PAID",
] as const
export type RollbackBack = { what: typeof ROLLBACK_BACK[number]; n: number }

/** What the dialog says it's about, and how the item was as it's shown, which rolling back sends. */
export type RollbackItem = {
    /** Its last change, or what stands for one: the same again, or it isn't the item that was shown. */
    seenAt: string
    will: RollbackWill
    /** What it's for, its title or its file, as a person wrote it. */
    purpose?: string | null
    /** What it comes to: a client expense's with its fee. */
    amount?: string | null
    /** A bonus or a deduction in days. */
    days?: number | null
    /** How many charges, or punches, it's on. */
    charges?: number
    punches?: number
    payslips?: number
    /** The day a month's payroll was paid. */
    paidOn?: string | null
    back?: RollbackBack[]
    /** Whether whoever did it is told. */
    told?: boolean
    /** Its day, or its first and last. */
    date?: string | null
    dateTo?: string | null
    /** Its month, 'YYYY-MM'. */
    month?: string | null
    /** A punch's time, "08:05". */
    time?: string | null
    /** Whose it is, or the client it's for. */
    name?: string | null
    nameAr?: string | null
}

/** The longest reason. */
export const ROLLBACK_REASON_MAX = 300

/** The reason as it's kept, or null where there's none or it's too long. */
export function rollbackReasonOf(raw: unknown): string | null {
    const reason = typeof raw === "string" ? raw.trim() : ""
    return reason && reason.length <= ROLLBACK_REASON_MAX ? reason : null
}
