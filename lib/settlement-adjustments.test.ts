import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { previewSettlement, type EmploymentEventRow } from "./employment"
import { toMinor, formatMinor } from "./payroll"
import { offsetMsIn } from "./time"
import { type PayrollDeductionRule } from "./payroll-deductions"
import { settlementAdjustmentLabel, settlementAdjustmentsOf } from "./payslip-line-label"
import { endContractRefusal } from "./end-contract"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * A final settlement takes the month's bonuses and deductions as its payslip
 * would (LATER_CHANGES_PLAN.md §7.47): days valued at the month's rate, an
 * amount as it is. October has 31 days, and 9,300.00 a month is 300.00 a day.
 */

const CAIRO = "Africa/Cairo"
const local = (year: number, month: number, day: number): Date => {
    const guess = Date.UTC(year, month - 1, day)
    return new Date(guess - offsetMsIn(new Date(guess), CAIRO))
}
const HIRED: EmploymentEventRow = { type: "HIRED", effectiveFrom: new Date(0), createdAt: new Date(0) }
const rates = [{ fromDay: 1, monthlyMinor: toMinor(9300) }]
const leaving = (day: number) => local(2026, 10, day + 1)

const BONUS_DAYS = { type: "BONUS" as const, reason: "Year-end", days: 2 }
const DEDUCTION_EGP = { type: "DEDUCTION" as const, reason: null, fixedMinor: toMinor(150) }

const settle = (day: number, more: Partial<Parameters<typeof previewSettlement>[0]> = {}) =>
    previewSettlement({ events: [HIRED], rates, endsAt: leaving(day), timeZone: CAIRO, adjustments: [BONUS_DAYS, DEDUCTION_EGP], ...more })

describe("a final settlement's bonuses and deductions", () => {
    it("adds the month's bonuses and takes its deductions, days at the month's rate and amounts as they are", () => {
        const p = settle(20)
        expect(formatMinor(p.earnedMinor)).toBe("6000.00")
        // Two days are 600.00 however many days were worked, as on a payslip.
        expect(p.adjustments.map(a => [a.type, a.days, formatMinor(a.amountMinor)])).toEqual([["BONUS", 2, "600.00"], ["DEDUCTION", null, "150.00"]])
        expect(formatMinor(p.adjustmentsMinor)).toBe("450.00")
        expect(formatMinor(p.netMinor)).toBe("6450.00")
    })

    it("takes the payroll deductions of the pay after them, as a payslip takes them of its net", () => {
        const TAX: PayrollDeductionRule = { id: "tax", kind: "INCOME_TAX", name: null, basis: "PERCENT", value: 10, sortOrder: 0 }
        const p = settle(20, { payrollDeductions: [TAX] })
        expect(formatMinor(p.payrollDeductionsMinor)).toBe("645.00")
        expect(formatMinor(p.netMinor)).toBe("5805.00")
    })

    it("comes to nothing against a payslip that paid them, so none is paid twice", () => {
        // October paid in full, with the bonus and the deduction on its payslip: 9,300.00 and 450.00.
        const p = settle(31, { paidMinor: toMinor(9750) })
        expect(formatMinor(p.netMinor)).toBe("0.00")
        expect(p.direction).toBe("SETTLED")
    })

    it("gives back what a paid payslip took for leave after the last working day (§7.70)", () => {
        // Leave from the 18th to the 31st, twelve work days, all on October's paid payslip: 9,300.00 less 3,600.00.
        const LEAVE = { type: "DEDUCTION" as const, reason: "Day off deduction", days: 3, payslipDays: 12 }
        const p = settle(20, { paidMinor: toMinor(5700), adjustments: [LEAVE] })
        // Twenty days less three are 5,100.00, and 5,700.00 was paid.
        expect(formatMinor(p.netMinor)).toBe("-600.00")
        // Ended at the leave's own end, nothing is left to settle.
        expect(formatMinor(settle(31, { paidMinor: toMinor(5700), adjustments: [{ ...LEAVE, days: 12 }] }).netMinor)).toBe("0.00")
    })

    it("gives back a debt that payslip's whole deduction made, not only the days still taken (§7.70)", () => {
        // Forty days deducted from 31: nothing paid, and nine days, 2,700.00, carried as a debt that stands.
        const p = settle(20, { paidMinor: 0, carriedMinor: toMinor(2700), adjustments: [{ type: "DEDUCTION", reason: "Day off deduction", days: 2, payslipDays: 40 }] })
        // Twenty days less two, and the debt given back: with it taken again, the 5,400.00 worked for.
        expect(formatMinor(p.carriedMinor)).toBe("2700.00")
        expect(formatMinor(p.netMinor)).toBe("8100.00")
    })

    it("takes a deduction larger than the pay, so the person owes it", () => {
        const p = settle(1, { adjustments: [{ type: "DEDUCTION", reason: null, days: 5 }] })
        expect(formatMinor(p.netMinor)).toBe("-1200.00")
        expect(p.direction).toBe("PERSON_OWES")
    })

    it("takes none for an owner's month, nor one that comes to nothing", () => {
        expect(settle(20, { owner: true }).adjustments).toEqual([])
        expect(settle(20, { adjustments: [{ type: "BONUS", reason: null, fixedMinor: 0 }] }).adjustments).toEqual([])
        // And none given, as before (§7.12): the settlement is unchanged.
        expect(formatMinor(settle(20, { adjustments: undefined }).netMinor)).toBe("6000.00")
    })
})

describe("what a paid payslip already carried as a debt", () => {
    it("is given back as far as the month's deductions made it, so it isn't owed twice", () => {
        // October paid with 9,300.00 less a 12,000.00 deduction: a net of nothing, and 2,700.00 carried as a debt.
        const p = settle(31, { paidMinor: 0, carriedMinor: toMinor(2700), adjustments: [{ type: "DEDUCTION", reason: null, fixedMinor: toMinor(12000) }] })
        expect(formatMinor(p.carriedMinor)).toBe("2700.00")
        expect(formatMinor(p.netMinor)).toBe("0.00")
    })

    it("is left as it was where the month's deductions didn't make it", () => {
        // Carried from something the settlement doesn't count, with no deductions for the month.
        expect(settle(31, { paidMinor: 0, carriedMinor: toMinor(500), adjustments: [] }).carriedMinor).toBe(0)
        // And only as far as the deductions go: 300.00 of deductions, 500.00 carried.
        expect(formatMinor(settle(31, { paidMinor: 0, carriedMinor: toMinor(500), adjustments: [{ type: "DEDUCTION", reason: null, fixedMinor: toMinor(300) }] }).carriedMinor)).toBe("300.00")
    })
})

describe("a settlement's bonus and deduction lines", () => {
    it("are named by their reason, or the word, with the days as on a payslip, in either language", () => {
        expect(settlementAdjustmentLabel({ type: "BONUS", reason: "Year-end", days: 2 }, k => en[k])).toBe("Year-end (2 days)")
        expect(settlementAdjustmentLabel({ type: "DEDUCTION", reason: null, days: null }, k => en[k])).toBe("Deduction")
        expect(settlementAdjustmentLabel({ type: "BONUS", reason: "  ", days: null }, k => ar[k], "ar")).toBe("مكافأة")
        expect(settlementAdjustmentLabel({ type: "DEDUCTION", reason: null, days: 3 }, k => ar[k], "ar")).toContain("٣")
    })

    it("are read back from what was kept, leaving out anything malformed", () => {
        expect(settlementAdjustmentsOf([
            { type: "BONUS", reason: "Year-end", days: 2, amount: 600 },
            { type: "DEDUCTION", reason: null, days: null, amount: 150 },
            { type: "OTHER", amount: 1 },
            { type: "BONUS", amount: "5" },
            null,
        ])).toEqual([
            { type: "BONUS", reason: "Year-end", days: 2, amount: 600 },
            { type: "DEDUCTION", reason: null, days: null, amount: 150 },
        ])
        expect(settlementAdjustmentsOf("nope")).toEqual([])
    })

    it("refuses to end with bonuses or deductions that changed, and reloads", () => {
        expect(endContractRefusal({ code: "SETTLEMENT_ADJUSTMENTS_CHANGED" })).toMatchObject({ key: "end_contract_changed", reload: true })
        // Or with days decided since, suspended ones (§7.71).
        expect(endContractRefusal({ code: "SETTLEMENT_DAYS_CHANGED" })).toMatchObject({ key: "end_contract_changed", reload: true })
        expect(readFileSync("components/profile/EndContractDialog.tsx", "utf8")).toContain("daysWorkedShown: preview.daysWorked")
    })

    it("are shown on End contract, the statement and its email", () => {
        const dialog = readFileSync("components/profile/EndContractDialog.tsx", "utf8")
        const page = readFileSync("app/(dashboard)/dashboard/documents/settlement/[id]/page.tsx", "utf8")
        const email = readFileSync("lib/services/payroll-delivery.service.ts", "utf8")
        expect(dialog).toContain("settlementAdjustmentLabel(a, t, locale)")
        expect(dialog).toContain("adjustmentsShown,")
        expect(page).toContain("settlementAdjustmentLabel(a, t, locale)")
        expect(email).toContain("settlementAdjustmentsOf(settlement.adjustments)")
    })
})
