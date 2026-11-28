/**
 * Paying back a salary advance (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance): one installment a month, in order,
 * from the first one's payroll month, each the amount over the months down to
 * the piastre and the last taking the rounding, as asking showed them
 * (lib/salary-advance.ts, installmentsOf). Taken in full, whatever the month's
 * pay: the payslip floors at 0 and carries the rest as a debt, as it does any
 * deduction's.
 *
 * Pure, and safe for the profile's card to import: what the card says is
 * left is what the next payroll takes.
 */

import type { Minor } from "./payroll"
import type { PayrollMonth } from "./salary-advance"

/** How a payslip line is traced back to the salary advance it pays back. */
export const SALARY_ADVANCE_SOURCE = "SALARY_ADVANCE"

/** The nth installment, from 1: the amount over the months, the last taking the rounding. */
export function installmentAmount(amountMinor: Minor, months: number, n: number): Minor {
    const each = Math.floor(amountMinor / months)
    return n === months ? amountMinor - each * (months - 1) : each
}

/** What the first `taken` of its installments come to. */
export function paidBack(amountMinor: Minor, months: number, taken: number): Minor {
    if (taken >= months) return amountMinor
    return Math.floor(amountMinor / months) * Math.max(0, taken)
}

/** An installment a payslip takes: which salary advance's, which one of how many, and how much. */
export type AdvanceInstallment = { advanceId: string; number: number; of: number; amountMinor: Minor }

/**
 * Its line's label as the payslip keeps it, in English, as every line's is:
 * the payslip says it in its own language by its source (lib/payslip-line-label.ts),
 * reading the numbers back from it.
 */
export const installmentLabel = (number: number, of: number) => `Salary advance, installment ${number} of ${of}`

/** The numbers back from a kept label, or null for one that isn't an installment's. */
export function installmentOfLabel(label: string): { number: number; of: number } | null {
    const m = /^Salary advance, installment (\d+) of (\d+)$/.exec(label)
    if (!m) return null
    const number = Number(m[1]), of = Number(m[2])
    return number >= 1 && number <= of ? { number, of } : null
}

const indexOf = (m: PayrollMonth) => m.year * 12 + m.month - 1

/** A salary advance being paid back, as a month's payroll reads it. */
export type Repaying = { id: string; amountMinor: Minor; months: number; taken: number; first: PayrollMonth }

/**
 * The installment a month's payroll takes of one salary advance: the next one
 * not taken yet, from its first month. None before its first month, and none
 * once all are taken. A month that took none, such as one they were left out
 * of, or one approved before paying back was built, leaves it for the next.
 */
export function dueInstallment(advance: Repaying, month: PayrollMonth): AdvanceInstallment | null {
    if (indexOf(month) < indexOf(advance.first)) return null
    if (advance.taken >= advance.months) return null
    const number = advance.taken + 1
    return { advanceId: advance.id, number, of: advance.months, amountMinor: installmentAmount(advance.amountMinor, advance.months, number) }
}

/**
 * When the next one is taken: the payroll month after the company's last one
 * approved, and never before its first.
 */
export function nextPayrollMonth(first: PayrollMonth, lastApproved: PayrollMonth | null): PayrollMonth {
    if (!lastApproved) return first
    const after = lastApproved.month === 12 ? { year: lastApproved.year + 1, month: 1 } : { year: lastApproved.year, month: lastApproved.month + 1 }
    return indexOf(after) > indexOf(first) ? after : first
}

/** One approved salary advance as their profile's card shows it. */
export type AdvanceBalance = {
    id: string
    amountMinor: Minor
    months: number
    taken: number
    paidMinor: Minor
    leftMinor: Minor
    /** The calendar day it was approved, in the company's calendar: "2026-11-28". */
    approvedOn: string
    repaid: boolean
    /** While it's being paid back: the next installment, and the payroll month it's due in. */
    next: (PayrollMonth & { number: number; amountMinor: Minor }) | null
}

/** What's paid back, what's left and the next installment of one approved salary advance. */
export function balanceOf(advance: Repaying & { approvedOn: string }, lastApproved: PayrollMonth | null): AdvanceBalance {
    const paidMinor = paidBack(advance.amountMinor, advance.months, advance.taken)
    const repaid = advance.taken >= advance.months
    const due = repaid ? null : nextPayrollMonth(advance.first, lastApproved)
    return {
        id: advance.id,
        amountMinor: advance.amountMinor,
        months: advance.months,
        taken: Math.min(advance.taken, advance.months),
        paidMinor,
        leftMinor: advance.amountMinor - paidMinor,
        approvedOn: advance.approvedOn,
        repaid,
        next: due && { ...due, number: advance.taken + 1, amountMinor: installmentAmount(advance.amountMinor, advance.months, advance.taken + 1) },
    }
}

/** The card's order: those being paid back first, then those repaid, the latest approved first in each. */
export function inCardOrder(balances: AdvanceBalance[]): AdvanceBalance[] {
    return [...balances].sort((a, b) => Number(a.repaid) - Number(b.repaid) || b.approvedOn.localeCompare(a.approvedOn) || a.id.localeCompare(b.id))
}
