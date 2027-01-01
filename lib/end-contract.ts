import type { TranslationKey } from '@/lib/translations'

/**
 * Ending someone's contract from their details, and handing over a leader's
 * team (a person's profile, part 5, PR 195): what's worked out and checked
 * before anything is sent, and what the server's refusals say, in the
 * reader's language.
 */

/** What ending on a date would settle at, as the employment route previews it. */
export type Settlement = {
    settles: true
    daysWorked: number
    earned: number
    paid: number
    /** Attendance after the leaving month's payroll closed, in the net (LATER_CHANGES_PLAN.md §7.10, PR 430). */
    attendance?: number
    net: number
    direction: 'COMPANY_OWES' | 'PERSON_OWES' | 'SETTLED'
    /** OWNER: a month they're among the owners, with no salary to settle (LATER_CHANGES_PLAN.md §7.3). */
    paidSource: 'PAYSLIP' | 'RUN_NOT_PAID' | 'NO_RUN' | 'OWNER'
    debtsOutstanding: number
    debtRecovered: number
    /** What they still hold of a cash advance, which becomes a debt; in debtsOutstanding too. */
    cashAdvanceHeld?: number
    payable: number
    /**
     * What's left of their salary advances being paid back, what the
     * settlement takes of it as picked, and what stays owed (LATER_CHANGES_PLAN.md
     * §7.5, step 5b). Nothing taken until it's picked.
     */
    salaryAdvances?: { way: 'TAKE' | 'KEEP' | null; left: number; taken: number; owed: number }
    /** Each payroll deduction it takes, by the days worked, before the net (LATER_CHANGES_PLAN.md §7.12, step 9c). */
    payrollDeductions?: { source: string; label: string; amount: number }[]
    expenseReimbursement?: number
    /** Custody the company owes them, paid with the settlement (LATER_CHANGES_PLAN.md §7.42). */
    custodyOwed?: number
    /** The month's bonuses and deductions, as its payslip would take them (LATER_CHANGES_PLAN.md §7.47). */
    adjustments?: { type: 'BONUS' | 'DEDUCTION'; reason: string | null; days: number | null; amount: number; leave?: { from: string; to: string } }[]
    /** What that month's payslip already carried as a debt, given back (§7.48). */
    carried?: number
    expenseSnapshot?: string
    waitingExpenses?: number
}

/**
 * Where the company's package has no Payroll, there's no settlement (DESIGN.md
 * §5.5, Dialog): what they still hold of a cash advance, which stays on it to
 * be returned, is all there is to say.
 */
export type NoSettlement = { settles: false; cashAdvanceHeld: number; waitingExpenses?: number }

/** What ending on a date would record, as the route previews it. */
export type Ending = Settlement | NoSettlement

/** This month's suspensions, as the route gives them with the preview. */
export type Timeline = { suspensions: { fromDay: number; toDay: number; deduct: boolean | null }[] }

/** The days of this month under a suspension nobody has ruled on. */
export function undecidedDays(timeline: Timeline | null | undefined): number {
    return (timeline?.suspensions ?? [])
        .filter(s => s.deduct === null)
        .reduce((days, s) => days + (s.toDay - s.fromDay + 1), 0)
}

/**
 * Whether ending on `lastWorkingDay` ends their access at once. Employment
 * ends at the start of the day after it, in the company's calendar
 * (endOfContractInstant), so a day before today has passed, and today's ends
 * tonight. `today` is the company's too.
 */
export function accessEndsNow(lastWorkingDay: string, today: string): boolean {
    return lastWorkingDay < today
}

/** The date, before anything is sent: one, typed in full. */
export function lastDayErrors({ lastWorkingDay }: { lastWorkingDay: string }): { lastWorkingDay?: TranslationKey } {
    // Picked on the calendar, it's whole or not there (PR 210).
    if (!lastWorkingDay) return { lastWorkingDay: 'end_contract_date_needed' }
    return {}
}

/**
 * Said under the date where it's about it, above the buttons otherwise.
 * `reload`: what the settlement counts changed meanwhile, so it's worked out
 * again for the figures to check (Codex review on PR 430), and for what it's
 * to ask (Codex review on PR 455).
 */
export type EndContractRefusal = { field?: 'lastWorkingDay' | 'salaryAdvances'; key: TranslationKey; reload?: true }

const REFUSED: Record<string, EndContractRefusal> = {
    // A date it can't read, which the calendar never sends: one is asked for.
    NOT_A_DATE: { field: 'lastWorkingDay', key: 'end_contract_date_needed' },
    NO_SALARY: { field: 'lastWorkingDay', key: 'end_contract_no_salary' },
    // After payroll closed and not over yet: its attendance goes in the settlement (PR 430).
    ATTENDANCE_NOT_OVER: { field: 'lastWorkingDay', key: 'end_contract_attendance_not_over' },
    // And with one of those days still to decide (Codex review on PR 430).
    ATTENDANCE_PENDING: { field: 'lastWorkingDay', key: 'end_contract_attendance_pending' },
    // When payroll closes, or their attendance after it, changed while it was worked out (Codex review on PR 430).
    PAYROLL_PERIOD_CHANGED: { key: 'end_contract_changed', reload: true },
    ATTENDANCE_CHANGED: { key: 'end_contract_changed', reload: true },
    // What's left of their salary advances, asked about and never assumed, or changed meanwhile (§7.5, step 5b).
    // Unanswered, worked out again: one approved while End contract was open is asked about (Codex review on PR 455).
    SALARY_ADVANCES_UNANSWERED: { field: 'salaryAdvances', key: 'end_contract_advances_missing', reload: true },
    SALARY_ADVANCES_CHANGED: { key: 'end_contract_advances_changed', reload: true },
    // Or their payroll deductions (§7.12, step 9c).
    PAYROLL_DEDUCTIONS_CHANGED: { key: 'end_contract_changed', reload: true },
    SETTLEMENT_EXPENSES_CHANGED: { key: 'end_contract_changed', reload: true },
    // Or the month's bonuses and deductions (§7.47).
    SETTLEMENT_ADJUSTMENTS_CHANGED: { key: 'end_contract_changed', reload: true },
    // Or whether their suspended days come out of pay (§7.71).
    SETTLEMENT_DAYS_CHANGED: { key: 'end_contract_changed', reload: true },
    // Or what the month's payroll paid them (§7.85).
    SETTLEMENT_PAID_CHANGED: { key: 'end_contract_changed', reload: true },
    SETTLEMENT_EXPENSES_WAITING: { key: 'end_contract_expenses_waiting', reload: true },
    LAST_ADMIN: { key: 'end_contract_last_admin' },
    ADMIN_IS_SUPER_ADMINS: { key: 'end_contract_admin' },
    USER_HAS_NO_COMPANY: { key: 'end_contract_no_company' },
}

/**
 * What a refusal of the preview or of ending says, by its code. 'quiet' for
 * the code prompt of a high-risk action, turned down: the prompt said what it
 * needed. Null for one with no code known here, said as the server put it.
 */
export function endContractRefusal(body: { code?: unknown } | null | undefined): EndContractRefusal | 'quiet' | null {
    const code = body?.code
    if (code === 'STEP_UP_REQUIRED' || code === 'MFA_ENROL_REQUIRED') return 'quiet'
    return typeof code === 'string' && Object.hasOwn(REFUSED, code) ? REFUSED[code] : null
}

const LEADER_REFUSED: Record<string, TranslationKey> = {
    LEADER_UNAVAILABLE: 'handoff_leader_archived',
    TEAM_LEADER_NOT_FOUND: 'handoff_leader_gone',
    NOT_A_LEADER: 'handoff_leader_gone',
    DIFFERENT_COMPANY: 'handoff_leader_refused',
    REASSIGN_TARGET_IS_LEAVING: 'handoff_leader_refused',
    ONLY_EMPLOYEES_HAVE_LEADERS: 'handoff_leader_refused',
    SELF_LEADERSHIP: 'handoff_leader_refused',
}

/** Why the leader picked to take a team can't, by the code lib/team-handoff-response.ts answers with. */
export function handoffRefusal(body: { code?: unknown } | null | undefined): TranslationKey | null {
    const code = body?.code
    return typeof code === 'string' && Object.hasOwn(LEADER_REFUSED, code) ? LEADER_REFUSED[code] : null
}

/**
 * The leaders who could take a team: not the one who's going, and none whose
 * account is archived, which the server refuses (lib/team-assignment.ts). The
 * list leaves out the deleted already.
 */
export function handoffLeaders<T extends { id: string; status?: string | null }>(leaders: T[], leaderId: string): T[] {
    return leaders.filter(l => l.id !== leaderId && l.status !== 'ARCHIVED')
}

/** A day the profile keeps, "30 November 2026", as it is wherever the viewer is: a day, not a moment. */
export function dayLabel(day: string, locale: string): string {
    const date = new Date(`${day}T00:00:00Z`)
    if (Number.isNaN(date.getTime())) return day
    return date.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Their team leaders, any of whom could take a team: every one, as pickers ask (app/api/users/route.ts). */
export const TEAM_LEADERS = '/api/users?role=TEAM_LEADER&limit=1000'
