import { describe, it, expect } from "vitest"
import { EXPENSE_SOURCE, EXPENSES_LINE_LABEL, payslipMonthFor, payslipMonthName, salaryPaidOf, takenIn } from "./expense-payslip"
import { readFileSync } from "node:fs"
import { buildEntry, type PersonMonth } from "./register"
import { timelineForMonth, type EmploymentEventRow } from "./employment"
import type { PayrollDeductionRule } from "./payroll-deductions"
import { payslipLineLabel } from "./payslip-line-label"
import { PAY_BACK_CLOSED, payBackReady, payBackStep, payOfferOf, type PayBackEvent } from "./expenses"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * An expense paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
 * 25b-2): which month it's added to, the one line that pays it, never taxed
 * nor taken back, and what Pay back and the lists say.
 */

describe("the month it's added to", () => {
    it("is the payroll month it was spent in, or the first still open once that one is approved (LATER_CHANGES_PLAN.md §7.85)", () => {
        const november = { year: 2026, month: 11 }
        expect(payslipMonthFor(november, null)).toEqual(november)
        expect(payslipMonthFor(november, { year: 2026, month: 10 })).toEqual(november)
        // Closed, or a later one is: the first after the latest approved.
        expect(payslipMonthFor(november, november)).toEqual({ year: 2026, month: 12 })
        expect(payslipMonthFor(november, { year: 2026, month: 12 })).toEqual({ year: 2027, month: 1 })
        // One spent after the latest approved month is its own month's, never one before it.
        expect(payslipMonthFor({ year: 2027, month: 1 }, november)).toEqual({ year: 2027, month: 1 })
    })

    it("is taken by its own month or a later one, never an earlier one", () => {
        const nov = { year: 2026, month: 11 }
        expect(takenIn(nov, nov)).toBe(true)
        expect(takenIn(nov, { year: 2026, month: 12 })).toBe(true)
        expect(takenIn(nov, { year: 2027, month: 1 })).toBe(true)
        expect(takenIn(nov, { year: 2026, month: 10 })).toBe(false)
        expect(takenIn({ year: 2027, month: 1 }, { year: 2026, month: 12 })).toBe(false)
    })

    it("is named in the page's language", () => {
        expect(payslipMonthName({ year: 2026, month: 11 }, "en")).toBe("November")
        expect(payslipMonthName({ year: 2026, month: 11 }, "ar")).toBe("نوفمبر")
    })
})

describe("on the payslip", () => {
    // November 2026, 10,000 a month.
    const month: PersonMonth = {
        userId: "e1", name: "Ehab One",
        timeline: timelineForMonth([{ type: "HIRED", effectiveFrom: new Date(0) } as EmploymentEventRow], 2026, 11, "Africa/Cairo"),
        rates: [{ fromDay: 1, monthlyMinor: 1_000_000 }],
        adjustments: [],
    }
    const tenPercent: PayrollDeductionRule[] = [{ id: "d-tax", kind: "INCOME_TAX", name: null, basis: "PERCENT", value: 10, sortOrder: 0 }]
    const lineOf = (lines: { source: string }[]) => lines.find(l => l.source === EXPENSE_SOURCE)

    it("is one earning, Expenses paid back, for the sum", () => {
        const entry = buildEntry({ ...month, expensesRepaidMinor: 18_050 })
        expect(lineOf(entry.lines)).toMatchObject({ kind: "EARNING", label: EXPENSES_LINE_LABEL, amountMinor: 18_050, source: EXPENSE_SOURCE, sourceId: null })
        expect(entry.totals.netMinor).toBe(1_000_000 + 18_050)
    })

    it("isn't taxed: the payroll deductions are worked out before it", () => {
        const without = buildEntry({ ...month, payrollDeductions: tenPercent })
        const withIt = buildEntry({ ...month, payrollDeductions: tenPercent, expensesRepaidMinor: 50_000 })
        const tax = (e: typeof without) => e.lines.filter(l => l.kind === "DEDUCTION").reduce((s, l) => s + l.amountMinor, 0)
        expect(tax(withIt)).toBe(tax(without))
        expect(tax(withIt)).toBe(100_000)
        expect(withIt.totals.netMinor).toBe(without.totals.netMinor + 50_000)
    })

    it("isn't taken back for a debt: recovery is worked out before it", () => {
        const debts = [{ id: "d1", outstandingMinor: 5_000_000, dueDate: new Date(0) }] as unknown as PersonMonth["debts"]
        const entry = buildEntry({ ...month, debts, expensesRepaidMinor: 30_000 })
        const recovered = entry.lines.filter(l => l.source === "DEBT_RECOVERY").reduce((s, l) => s + l.amountMinor, 0)
        expect(recovered).toBe(1_000_000)
        expect(entry.totals.netMinor).toBe(30_000)
    })

    it("is left off for someone left out of the month, and for nothing to pay", () => {
        expect(lineOf(buildEntry({ ...month, exclusion: { reason: "On leave" }, expensesRepaidMinor: 18_050 }).lines)).toBeUndefined()
        expect(lineOf(buildEntry({ ...month, expensesRepaidMinor: 0 }).lines)).toBeUndefined()
        expect(lineOf(buildEntry(month).lines)).toBeUndefined()
    })

    it("is called Expenses paid back in the payslip's language", () => {
        const line = { label: EXPENSES_LINE_LABEL, source: EXPENSE_SOURCE, sourceId: null }
        expect(payslipLineLabel(line, k => en[k])).toBe("Expenses paid back")
        expect(payslipLineLabel(line, k => ar[k], "ar")).toBe("مصروفات مستردة")
    })
})

describe("Pay back's third way", () => {
    const run = (...events: PayBackEvent[]) => events.reduce(payBackStep, PAY_BACK_CLOSED)
    const nov = { year: 2026, month: 11 }

    it("reads the payslip's month from the server, and nothing else as one", () => {
        expect(payOfferOf({ data: { custody: false, held: 0, payslip: nov } })).toEqual({ custody: false, held: 0, payslip: nov })
        expect(payOfferOf({ data: { custody: false, held: 0, payslip: null } })?.payslip).toBeNull()
        expect(payOfferOf({ data: { custody: false, held: 0, payslip: { year: 2026, month: 13 } } })?.payslip).toBeNull()
        expect(payOfferOf({ data: { custody: false, held: 0, payslip: { year: "2026", month: 11 } } })?.payslip).toBeNull()
        expect(payOfferOf({ data: { custody: false, held: 0 } })?.payslip).toBeNull()
    })

    it("may be picked only where it's offered", () => {
        const offered = run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: { custody: false, held: 0, payslip: nov }, amount: 180 }, { type: "way", way: "PAYSLIP" })
        expect(offered.way).toBe("PAYSLIP")
        expect(payBackReady(offered, 180)).toBe(true)
        const not = run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: { custody: false, held: 0, payslip: null }, amount: 180 }, { type: "way", way: "PAYSLIP" })
        expect(not.way).toBe("CASH")
        expect(payBackReady({ ...offered, offer: { custody: false, held: 0, payslip: null } }, 180)).toBe(false)
    })
})

describe("on the lists", () => {
    it("says which payslip it waits for, then that it was paid on it", async () => {
        const { paidHow, moneyIn } = await import("@/components/expenses/shared")
        const t = (key: string) => en[key as keyof typeof en] ?? key
        const tAr = (key: string) => ar[key as keyof typeof ar] ?? key
        const money = moneyIn("en", "EGP")
        const base = { amount: "180.00", payWay: "PAYSLIP" as const, fromCustody: null, payslip: { year: 2026, month: 11 } }
        expect(paidHow(t as never, { ...base, status: "APPROVED", paidOn: null }, money, "en")).toBe("On November's payslip")
        expect(paidHow(t as never, { ...base, status: "PAID", paidOn: "2026-12-15" }, money, "en")).toBe("Paid back on November's payslip, 15 Dec 2026")
        expect(paidHow(tAr as never, { ...base, status: "APPROVED", paidOn: null }, money, "ar")).toBe("على قسيمة راتب نوفمبر")
        // Neither paid nor on a payslip: nothing to say.
        expect(paidHow(t as never, { ...base, payWay: null, payslip: null, status: "APPROVED", paidOn: null }, money, "en")).toBeNull()
    })

    it("has every word in both languages, with the same blanks", () => {
        for (const key of [
            "payslip_line_expenses", "expenses_pay_way_PAYSLIP", "expenses_pay_payslip_hint", "expenses_pay_confirm_payslip",
            "expenses_payslip_toast", "expenses_on_payslip", "expenses_paid_PAYSLIP", "expenses_err_payslip_unavailable",
        ] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
            expect(ar[key].match(/\{\w+\}/g) ?? [], key).toEqual(en[key].match(/\{\w+\}/g) ?? [])
        }
    })
})

describe("at a contract's end", () => {
    it("counts only the salary a paid payslip paid, never the expenses it paid back (Codex on PR 465)", () => {
        expect(salaryPaidOf(1_018_050, 18_050)).toBe(1_000_000)
        expect(salaryPaidOf(1_000_000, 0)).toBe(1_000_000)
        // Its deductions took more than the pay: the reimbursement only lessened what's carried.
        expect(salaryPaidOf(10_000, 30_000)).toBe(0)
        const settlement = readFileSync("lib/services/settlement.service.ts", "utf8")
        expect(settlement).toMatch(/lines: \{ where: \{ source: EXPENSE_SOURCE \}/)
        expect(settlement).toMatch(/minor: salaryPaidOf\(toMinor\(payslip\.netAmount\.toString\(\)\), expensesMinor\)/)
    })
})
