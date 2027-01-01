/**
 * An expense paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
 * 25b-2; DESIGN.md §5.5, Expenses): which payroll month it's added to, and
 * the one line a payslip pays them back with.
 *
 * Pure, and safe for a client component to import.
 */

import type { Minor } from "./payroll"
import { ownerIn } from "./owners"

/** How a payslip line is traced back to the expenses it pays back. */
export const EXPENSE_SOURCE = "EXPENSE"

/** Its line's label as the payslip keeps it, in English, as every line's is (lib/payslip-line-label.ts says it in the page's language). */
export const EXPENSES_LINE_LABEL = "Expenses paid back"

export type PayrollMonthOf = { year: number; month: number }

/**
 * The month it's added to: the payroll month it was spent in, whenever it was
 * added or approved, or, that one closed, the first still open: the one after
 * the latest approved (or paid), null where none has been.
 */
export function payslipMonthFor(spentIn: PayrollMonthOf, latestApproved: PayrollMonthOf | null): PayrollMonthOf {
    if (!latestApproved || !takenIn(spentIn, latestApproved)) return spentIn
    return latestApproved.month === 12 ? { year: latestApproved.year + 1, month: 1 } : { year: latestApproved.year, month: latestApproved.month + 1 }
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

type PayrollPerson = { status: string; ownerPeriods: { id: string; startsAt: Date; endsAt: Date | null }[] }

/**
 * Whether one added to a payslip can no longer be paid by it: whose it is
 * has left payroll since, removed, their contract ended, or an owner for the
 * month it's kept for. Pay back is then offered for it again (Codex on PR 465).
 */
export function leftPayroll(person: PayrollPerson, kept: { payWay: string | null; paidAt: Date | null; payslipYear: number | null; payslipMonth: number | null }): boolean {
    if (kept.payWay !== "PAYSLIP" || kept.paidAt || kept.payslipYear === null || kept.payslipMonth === null) return false
    if (person.status === "ARCHIVED" || person.status === "DELETED") return true
    return ownerIn(person.ownerPeriods, `${kept.payslipYear}-${String(kept.payslipMonth).padStart(2, "0")}`)
}
