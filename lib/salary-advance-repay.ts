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
import { largestInstallment, type PayrollMonth } from "./salary-advance"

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

/**
 * An installment a payslip takes: which salary advance's, which one of how
 * many, and how much. Settled early by payroll, it's all that's left, from
 * `number` to `to` (§7.5, step 5a, PR 454).
 */
export type AdvanceInstallment = { advanceId: string; number: number; to?: number; of: number; amountMinor: Minor }

/**
 * Its line's label as the payslip keeps it, in English, as every line's is:
 * the payslip says it in its own language by its source (lib/payslip-line-label.ts),
 * reading the numbers back from it.
 */
export const installmentLabel = (number: number, of: number, to = number) => to > number
    ? `Salary advance, installments ${number} to ${to} of ${of}`
    : `Salary advance, installment ${number} of ${of}`

/**
 * The numbers back from a kept label, or null for one that isn't an
 * installment's: one installment, or, settled early by payroll, those from
 * `number` to `to`.
 */
export function installmentOfLabel(label: string): { number: number; to?: number; of: number } | null {
    const one = /^Salary advance, installment (\d+) of (\d+)$/.exec(label)
    if (one) {
        const number = Number(one[1]), of = Number(one[2])
        return number >= 1 && number <= of ? { number, of } : null
    }
    const rest = /^Salary advance, installments (\d+) to (\d+) of (\d+)$/.exec(label)
    if (!rest) return null
    const number = Number(rest[1]), to = Number(rest[2]), of = Number(rest[3])
    return number >= 1 && number < to && to <= of ? { number, to, of } : null
}

const indexOf = (m: PayrollMonth) => m.year * 12 + m.month - 1

/**
 * A salary advance being paid back, as a month's payroll reads it: the month
 * its next installment is moved to, if it was, and whether it's settled early
 * by payroll (§7.5, step 5a, PR 454).
 */
export type Repaying = {
    id: string; amountMinor: Minor; months: number; taken: number; first: PayrollMonth; moved?: PayrollMonth | null; rest?: boolean
    /** Taken by a final settlement, in full or in part: no payroll takes any more of it (§7.5, step 5b). */
    stopped?: boolean
}

/** No installment is taken before it: the month its next was moved to, or its first. */
const fromMonth = (advance: Pick<Repaying, "first" | "moved">) => advance.moved ?? advance.first

/**
 * The installment a month's payroll takes of one salary advance: the next one
 * not taken yet, from its first month, or the month its next was moved to.
 * None before then, and none once all are taken. A month that took none, such
 * as one they were left out of, or one approved before paying back was built,
 * leaves it for the next. Settled early by payroll, it's all that's left.
 */
export function dueInstallment(advance: Repaying, month: PayrollMonth): AdvanceInstallment | null {
    if (advance.stopped) return null
    if (indexOf(month) < indexOf(fromMonth(advance))) return null
    if (advance.taken >= advance.months) return null
    const number = advance.taken + 1
    if (advance.rest && number < advance.months) {
        return { advanceId: advance.id, number, to: advance.months, of: advance.months, amountMinor: advance.amountMinor - paidBack(advance.amountMinor, advance.months, advance.taken) }
    }
    return { advanceId: advance.id, number, of: advance.months, amountMinor: installmentAmount(advance.amountMinor, advance.months, number) }
}

/**
 * What a month takes of one still open, among their other debts when another
 * is asked for or approved: its largest installment, or, settled early by the
 * next payroll, all that's left (§7.5, step 5a, PR 454; Codex review).
 */
export function monthlyTake(advance: { amountMinor: Minor; months: number; taken: number; rest: boolean; stopped?: boolean }): Minor {
    // Taken by a final settlement, what's left is owed, and no payroll takes it (§7.5, step 5b).
    if (advance.stopped) return 0
    return advance.rest ? advance.amountMinor - paidBack(advance.amountMinor, advance.months, advance.taken) : largestInstallment(advance.amountMinor, advance.months)
}

/** How a salary advance may be settled early: received, or by the next payroll (§7.5, step 5a, PR 454). */
export const SETTLE_WAYS = ["CASH", "BANK_TRANSFER", "PAYROLL"] as const
export type SettleWay = typeof SETTLE_WAYS[number]

/** What's wrong with how it's settled, as said under its choice; null where it's one of the three. */
export const settleCheck = (by: string): "salary_advance_settle_missing" | null =>
    (SETTLE_WAYS as readonly string[]).includes(by) ? null : "salary_advance_settle_missing"

const plus = (m: PayrollMonth, n: number): PayrollMonth => {
    const i = indexOf(m) + n
    return { year: Math.floor(i / 12), month: (i % 12) + 1 }
}

/**
 * The payroll months its next installment may be moved to (§7.5, step 5a,
 * PR 454): the 12 from the first it may be taken in, which is the month after
 * the company's last approved payroll and never before its first
 * installment's, without the one it's due in. Moved back, a move is undone.
 * None once it's repaid.
 */
export function moveMonths(advance: Pick<Repaying, "taken" | "months" | "first" | "moved">, lastApproved: PayrollMonth | null): PayrollMonth[] {
    if (advance.taken >= advance.months) return []
    const from = nextPayrollMonth(advance.first, lastApproved)
    const due = indexOf(nextPayrollMonth(fromMonth(advance), lastApproved))
    return Array.from({ length: 12 }, (_, n) => plus(from, n)).filter(m => indexOf(m) !== due)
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

/**
 * What a contract's end may do with what's left of a person's salary
 * advances being paid back, one answer for all of them (§7.5, step 5b): take
 * it from the final settlement, or keep the installments going.
 */
export const END_WAYS = ["TAKE", "KEEP"] as const
export type EndWay = typeof END_WAYS[number]

/** What's wrong with the answer, as said under its choice; null where it's one of the two. */
export const endCheck = (way: string | null | undefined): "end_contract_advances_missing" | null =>
    (END_WAYS as readonly string[]).includes(way ?? "") ? null : "end_contract_advances_missing"

/** What's left of one: what its installments haven't paid back, less what final settlements took of it. */
export function leftOf(advance: { amountMinor: Minor; months: number; taken: number; endTakenMinor?: Minor }): Minor {
    if (advance.taken >= advance.months) return 0
    return Math.max(0, advance.amountMinor - paidBack(advance.amountMinor, advance.months, advance.taken) - (advance.endTakenMinor ?? 0))
}

/**
 * What a final settlement takes of each, in the order given (the one approved
 * first first), out of what it pays once the debts are taken: at most what's
 * left of each, and never more than there is.
 */
export function advanceTakes(availableMinor: Minor, advances: { id: string; leftMinor: Minor }[]): { id: string; takenMinor: Minor }[] {
    let remaining = Math.max(0, availableMinor)
    return advances.map(a => {
        const takenMinor = Math.min(Math.max(0, a.leftMinor), remaining)
        remaining -= takenMinor
        return { id: a.id, takenMinor }
    })
}

/**
 * What a contract's end picked for one, as the card shows it: what the final
 * settlement took, its last working day, and the installment it took it from,
 * payslips having taken the ones before (Codex review on PR 455); none kept,
 * nor on one taken before that was kept.
 */
export type AtEnd = { way: "TAKEN" | "KEPT"; takenMinor: Minor; on: string; from?: number | null }

/**
 * Owed: taken by a final settlement in part, or kept once their contract has
 * ended. No payroll takes it, and it's marked received (§7.5, step 5b).
 */
export const isOwed = (advance: { repaid: boolean; atEnd: Pick<AtEnd, "way"> | null; ended: boolean }) =>
    !advance.repaid && !!advance.atEnd && (advance.atEnd.way === "TAKEN" || advance.ended)

/**
 * How it's settled, as the card shows it and managing checks it: one settled
 * by the next payroll and then taken by a final settlement, or kept once
 * their contract has ended, isn't the payroll's to take any more, so it's
 * shown as not settled, and may be marked received (§7.5, step 5b). Kept
 * while payroll may still take it, before they've left or reinstated, it's
 * still settled so, as payroll takes all that's left (Codex review on PR 455).
 */
export const shownSettleBy = (settleBy: string | null, atEnd: string | null, ended: boolean) =>
    settleBy === "PAYROLL" && (atEnd === "TAKEN" || (atEnd === "KEPT" && ended)) ? null : settleBy

/** How one was settled early, as kept: how, the day, and the installment it settled from. */
export type Settled = { by: SettleWay; on: string; from: number }

/** One approved salary advance as their profile's card shows it. */
export type AdvanceBalance = {
    id: string
    amountMinor: Minor
    months: number
    /** The installments payslips took; settled early, those before it was. */
    taken: number
    /** What they came to. */
    paidMinor: Minor
    leftMinor: Minor
    /** The calendar day it was approved, in the company's calendar: "2026-11-28". */
    approvedOn: string
    repaid: boolean
    /** While it's being paid back: the next installment, and the payroll month it's due in; all that's left, from `number` to `to`, settled by payroll. */
    next: (PayrollMonth & { number: number; to?: number; amountMinor: Minor }) | null
    /** Settled early: how, the day, and what was left when it was. */
    settled: { by: SettleWay; on: string; amountMinor: Minor } | null
    /** The payroll months its next installment may be moved to; none once repaid, nor while it's owed. */
    moveTo: PayrollMonth[]
    /** What a contract's end picked for it, if one did (§7.5, step 5b). */
    atEnd: AtEnd | null
    /** Owed since their contract ended: no payroll takes it, and it's marked received. */
    owed: boolean
}

/**
 * What's paid back, what's left and the next installment of one approved
 * salary advance. Settled early, what payslips took before it was, and what
 * was left then (§7.5, step 5a, PR 454).
 */
export function balanceOf(advance: Repaying & { approvedOn: string; settled?: Settled | null; atEnd?: AtEnd | null; ended?: boolean }, lastApproved: PayrollMonth | null): AdvanceBalance {
    const atEnd = advance.atEnd ?? null
    // Settled by the next payroll and then taken, or kept once they've left, the payroll's isn't how any more (§7.5, step 5b).
    const settled = advance.settled && shownSettleBy(advance.settled.by, atEnd?.way ?? null, advance.ended === true) ? advance.settled : null
    const repaid = advance.taken >= advance.months
    const owed = isOwed({ repaid, atEnd, ended: advance.ended === true })
    // What payslips took: before it was settled early, or before a final settlement took it (Codex review on PR 455).
    const before = settled ? settled.from - 1 : atEnd?.from ? atEnd.from - 1 : Math.min(advance.taken, advance.months)
    const paidMinor = paidBack(advance.amountMinor, advance.months, before)
    const takenAtEnd = atEnd?.takenMinor ?? 0
    const due = repaid || owed ? null : nextPayrollMonth(fromMonth(advance), lastApproved)
    const installment = due && dueInstallment({ ...advance, rest: settled?.by === "PAYROLL" }, due)
    return {
        id: advance.id,
        amountMinor: advance.amountMinor,
        months: advance.months,
        taken: before,
        paidMinor,
        leftMinor: repaid ? 0 : leftOf({ ...advance, endTakenMinor: takenAtEnd }),
        approvedOn: advance.approvedOn,
        repaid,
        next: due && installment && { ...due, number: installment.number, ...(installment.to ? { to: installment.to } : {}), amountMinor: installment.amountMinor },
        settled: settled && { by: settled.by, on: settled.on, amountMinor: advance.amountMinor - paidMinor - takenAtEnd },
        moveTo: owed ? [] : moveMonths(advance, lastApproved),
        atEnd,
        owed,
    }
}

/** The card's order: those being paid back first, then those repaid, the latest approved first in each. */
export function inCardOrder(balances: AdvanceBalance[]): AdvanceBalance[] {
    return [...balances].sort((a, b) => Number(a.repaid) - Number(b.repaid) || b.approvedOn.localeCompare(a.approvedOn) || a.id.localeCompare(b.id))
}
