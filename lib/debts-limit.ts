/**
 * Whose debts take more of a month's pay than the company's limit on all
 * debts together (LATER_CHANGES_PLAN.md §7.12, point 3; DESIGN.md §5.5, Debts
 * over the limit): what the Payroll page warns of while the month is a draft.
 * A warning only: nothing here changes what's paid or stops an approval.
 *
 * Measured as asking for a salary advance measures it (lib/salary-advance.ts),
 * so one person has one limit in both places: the percentage of their monthly
 * salary's net pay after the payroll deductions, whatever the month's
 * attendance. Counted are the lines the month takes for debts: a salary
 * advance's installments and what's taken back of a debt.
 *
 * Pure, and safe for the page to import.
 */

import type { Minor } from "./payroll"
import { DEBT_RECOVERY_SOURCE } from "./debt-recovery"
import { percentOf } from "./payroll-deductions"
import { payrollMonthKey, type PayrollMonth } from "./salary-advance"
import { SALARY_ADVANCE_SOURCE, type AdvanceBalance } from "./salary-advance-repay"

/** Whether a payslip's line pays back a debt: what the limit is on. */
export const isDebtLine = (line: { source: string }): boolean =>
    line.source === SALARY_ADVANCE_SOURCE || line.source === DEBT_RECOVERY_SOURCE

/** One person over it: what the month takes for debts, of what, and the most it may. */
export interface DebtsOver {
    userId: string
    /** The monthly salary less the payroll deductions. */
    netMinor: Minor
    capMinor: Minor
    takenMinor: Minor
}

/** Who's over the limit, in the register's order. At the limit isn't over it. */
export function debtsOver(
    entries: { userId: string; lines: { source: string; amountMinor: Minor }[] }[],
    monthlyNets: ReadonlyMap<string, Minor>,
    percent: number,
): DebtsOver[] {
    return entries.flatMap(entry => {
        const takenMinor = entry.lines.filter(isDebtLine).reduce((sum, line) => sum + line.amountMinor, 0)
        const netMinor = monthlyNets.get(entry.userId) ?? 0
        const capMinor = percentOf(netMinor, percent)
        return takenMinor > capMinor ? [{ userId: entry.userId, netMinor, capMinor, takenMinor }] : []
    })
}

/**
 * The salary advance whose next installment moving would take off this month:
 * one due in it, with a month to move to. Not one due in an earlier month
 * still open, whose installment a later draft shows too: moved into this
 * month, it would still be taken here. Nor to an earlier month, as one already
 * moved here has among its own: this month would take it all the same (Codex
 * review on PR 665). The largest installment first, so with more than one,
 * once it's moved the next is offered.
 */
export function installmentToMove(advances: AdvanceBalance[], month: PayrollMonth): AdvanceBalance | null {
    const here = payrollMonthKey(month)
    return advances
        .map(a => ({ ...a, moveTo: a.moveTo.filter(m => payrollMonthKey(m) > here) }))
        .filter(a => a.next && payrollMonthKey(a.next) === here && a.moveTo.length > 0)
        .sort((a, b) => b.next!.amountMinor - a.next!.amountMinor)[0] ?? null
}
