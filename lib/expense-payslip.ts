/**
 * An expense paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
 * 25b-2; DESIGN.md §5.5, Expenses): which payroll month it's added to, and
 * the one line a payslip pays them back with.
 *
 * Pure, and safe for a client component to import.
 */

import type { Minor } from "./payroll"

/** How a payslip line is traced back to the expenses it pays back. */
export const EXPENSE_SOURCE = "EXPENSE"

/** Its line's label as the payslip keeps it, in English, as every line's is (lib/payslip-line-label.ts says it in the page's language). */
export const EXPENSES_LINE_LABEL = "Expenses paid back"

export type PayrollMonthOf = { year: number; month: number }

/**
 * The month it's added to: the payroll month today falls in, or the one
 * after where that one is approved or paid, as a salary advance's first
 * installment is found.
 */
export function payslipMonthFor(thisMonth: PayrollMonthOf, thisMonthApproved: boolean): PayrollMonthOf {
    if (!thisMonthApproved) return thisMonth
    return thisMonth.month === 12 ? { year: thisMonth.year + 1, month: 1 } : { year: thisMonth.year, month: thisMonth.month + 1 }
}

/**
 * Whether a month's payroll takes one kept for `kept`: its own month, or a
 * later one, so one whose month was approved without it, or left them out,
 * is taken by the next.
 */
export function takenIn(kept: PayrollMonthOf, month: PayrollMonthOf): boolean {
    return kept.year * 12 + kept.month <= month.year * 12 + month.month
}

/** What a month pays someone back: the sum, and which expenses, so approving it marks exactly those paid. */
export type ExpensesRepaid = { amountMinor: Minor; ids: string[] }

/** A payroll month's name in the page's language, as Pay back and the list say it: "November", «نوفمبر». */
export function payslipMonthName(m: PayrollMonthOf, locale: string): string {
    return new Date(Date.UTC(m.year, m.month - 1, 1)).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { month: "long", timeZone: "UTC" })
}

/**
 * What a paid payslip paid as salary, for a final settlement to count as paid
 * already: its net, less the expenses it paid back, which were their own money
 * (Codex on PR 465). Never below nothing.
 */
export function salaryPaidOf(netMinor: Minor, expensesRepaidMinor: Minor): Minor {
    return Math.max(0, netMinor - expensesRepaidMinor)
}
