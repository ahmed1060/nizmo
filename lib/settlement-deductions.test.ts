import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { previewSettlement, type EmploymentEventRow } from "./employment"
import { toMinor, formatMinor } from "./payroll"
import { offsetMsIn } from "./time"
import { deductionsOf, deductionWords, type PayrollDeductionRule } from "./payroll-deductions"
import { endContractRefusal } from "./end-contract"

/**
 * A final settlement takes the payroll deductions a payslip would, by the
 * days worked (LATER_CHANGES_PLAN.md §7.12, step 9c; DESIGN.md §5.5, Payroll
 * deductions). October has 31 days, and 9,300.00 a month is 300.00 a day.
 */

const CAIRO = "Africa/Cairo"
const local = (year: number, month: number, day: number): Date => {
    const guess = Date.UTC(year, month - 1, day)
    return new Date(guess - offsetMsIn(new Date(guess), CAIRO))
}
const HIRED: EmploymentEventRow = { type: "HIRED", effectiveFrom: new Date(0), createdAt: new Date(0) }
const rates = [{ fromDay: 1, monthlyMinor: toMinor(9300) }]
// The day after the last working day.
const leaving = (day: number) => local(2026, 10, day + 1)

const TAX: PayrollDeductionRule = { id: "tax", kind: "INCOME_TAX", name: null, basis: "PERCENT", value: 10, sortOrder: 0 }
const SOCIAL: PayrollDeductionRule = { id: "social", kind: "SOCIAL_INSURANCE", name: null, basis: "PERCENT", value: 11, sortOrder: 0 }
const UNION: PayrollDeductionRule = { id: "union", kind: "OTHER", name: "Union fee", basis: "AMOUNT", value: 310, sortOrder: 0 }
const RULES = [UNION, SOCIAL, TAX]

const settle = (day: number, more: Partial<Parameters<typeof previewSettlement>[0]> = {}) =>
    previewSettlement({ events: [HIRED], rates, endsAt: leaving(day), timeZone: CAIRO, payrollDeductions: RULES, ...more })
const lines = (p: ReturnType<typeof previewSettlement>) => p.payrollDeductions.map(l => `${l.label} ${formatMinor(l.amountMinor)}`)

describe("a final settlement's payroll deductions", () => {
    it("takes each percentage of the pay for the days worked, and each fixed amount by the days worked", () => {
        const p = settle(20)
        expect(formatMinor(p.earnedMinor)).toBe("6000.00")
        // In a payslip's order: income tax, social insurance, then the company's own. 310.00 for 20 days of 31 is 200.00.
        expect(lines(p)).toEqual(["Income tax 600.00", "Social insurance 660.00", "Union fee 200.00"])
        expect(formatMinor(p.payrollDeductionsMinor)).toBe("1460.00")
        expect(formatMinor(p.netMinor)).toBe("4540.00")
        expect(p.payrollDeductions.map(l => [l.source, l.sourceId])).toEqual([["INCOME_TAX", "tax"], ["SOCIAL_INSURANCE", "social"], ["PAYROLL_DEDUCTION", "union"]])
    })

    it("counts the attendance after the month's close in the pay they're taken from", () => {
        const p = settle(20, { attendanceMinor: toMinor(100) })
        expect(lines(p)).toEqual(["Income tax 610.00", "Social insurance 671.00", "Union fee 200.00"])
        expect(formatMinor(p.netMinor)).toBe("4619.00")
    })

    it("prorates monthly bracket thresholds and insured wage limits for days worked", () => {
        const p = settle(20, { payrollDeductions: [
            { ...TAX, calculation: { brackets: [{ from: 0, rate: 0 }, { from: 3_100, rate: 10 }] } },
            { ...SOCIAL, calculation: { insuredWage: { min: 1_550, max: 6_200 } } },
        ] })
        expect(lines(p)).toEqual(["Income tax 400.00", "Social insurance 440.00"])
    })

    it("sets the pay for the days worked after its deductions against a payslip already paid, so none comes back to them", () => {
        // October paid in full: 9,300.00 less 930.00, 1,023.00 and 310.00 is 7,037.00.
        const p = settle(28, { paidMinor: toMinor(7037) })
        expect(formatMinor(p.earnedMinor)).toBe("8400.00")
        expect(lines(p)).toEqual(["Income tax 840.00", "Social insurance 924.00", "Union fee 280.00"])
        // 8,400.00 less 2,044.00 is 6,356.00, and 7,037.00 was paid: 681.00 is owed back.
        expect(formatMinor(p.netMinor)).toBe("-681.00")
        expect(p.direction).toBe("PERSON_OWES")
    })

    it("never takes more than the pay for those days", () => {
        const p = settle(20, { payrollDeductions: [TAX, SOCIAL, { ...UNION, value: 10_000 }] })
        expect(lines(p)).toEqual(["Income tax 600.00", "Social insurance 660.00", "Union fee 4740.00"])
        expect(p.netMinor).toBe(0)
    })

    it("takes none from an owner's month, and none where there are none", () => {
        const owner = settle(20, { owner: true })
        expect(owner.payrollDeductions).toEqual([])
        expect(owner.netMinor).toBe(0)
        const none = settle(20, { payrollDeductions: [] })
        expect(none.payrollDeductions).toEqual([])
        expect(formatMinor(none.netMinor)).toBe("6000.00")
        const unsaid = previewSettlement({ events: [HIRED], rates, endsAt: leaving(20), timeZone: CAIRO })
        expect(formatMinor(unsaid.netMinor)).toBe("6000.00")
    })

    it("takes none, and owes nothing back, for days not worked", () => {
        // Hired after the date chosen, so no day of the month is worked. (Leaving on a month's last day settles
        // that month, its days worked and all, LATER_CHANGES_PLAN.md §7.42.)
        const later: EmploymentEventRow = { type: "HIRED", effectiveFrom: local(2026, 10, 1), createdAt: new Date(0) }
        const p = previewSettlement({ events: [later], rates, endsAt: local(2026, 9, 21), timeZone: CAIRO, payrollDeductions: RULES })
        expect(p.daysWorked).toBe(0)
        expect(p.payrollDeductions).toEqual([])
        // Only the percentages of attendance after the close, then: no fixed amount for no days.
        const after = previewSettlement({ events: [later], rates, endsAt: local(2026, 9, 21), timeZone: CAIRO, payrollDeductions: RULES, attendanceMinor: toMinor(100) })
        expect(lines(after)).toEqual(["Income tax 10.00", "Social insurance 11.00"])
    })
})

describe("the wiring", () => {
    const code = (path: string) => readFileSync(path, "utf8")
    const service = () => code("lib/services/settlement.service.ts")
    const route = () => code("app/api/users/[id]/employment/route.ts")
    const dialog = () => code("components/profile/EndContractDialog.tsx")
    const statementRoute = () => code("app/api/settlements/[id]/route.ts")
    const statement = () => code("app/(dashboard)/dashboard/documents/settlement/[id]/page.tsx")
    const email = () => code("lib/services/payroll-delivery.service.ts")

    it("works the settlement out with the person's deductions, as the month was approved with or as they are", () => {
        expect(service()).toContain("const payrollDeductions = owner || !companyId ? [] : await this.deductionsFor(companyId, userId, year, month)")
        expect(service()).toContain("rulesFor(deductionsKept(run.payrollDeductions), peopleKept(run.personDeductions).get(userId))")
        expect(service()).toContain("rulesFor(await PayrollDeductionService.rules(companyId, db), (await PersonDeductionService.settings(companyId, db)).get(userId))")
        expect(service()).toContain("previewSettlement({ events, rates, endsAt, paidMinor, timeZone, owner, attendanceMinor, payrollDeductions, adjustments, carriedMinor })")
    })

    it("takes a month taken as paid as paid after its deductions", () => {
        expect(service()).toContain("assumedGrossMinor - deductionLines(assumedGrossMinor, payrollDeductions).reduce((sum, l) => sum + l.amountMinor, 0)")
    })

    it("reads them again holding the company, and refuses an ending whose deductions changed meanwhile", () => {
        const held = service().slice(service().indexOf('SELECT 1 FROM "Company" WHERE id = ${companyId} FOR SHARE'))
        expect(held.indexOf('throw new Error("PAYROLL_DEDUCTIONS_CHANGED")')).toBeGreaterThan(0)
        expect(route()).toContain('return ApiResponse.refused(409, "The payroll deductions changed while this was worked out. Try again.", "PAYROLL_DEDUCTIONS_CHANGED")')
        expect(endContractRefusal({ code: "PAYROLL_DEDUCTIONS_CHANGED" })).toEqual({ key: "end_contract_changed", reload: true })
        // As End contract showed them, sent and compared.
        expect(dialog()).toContain("const deductionsShown = preview?.settles ? (preview.payrollDeductions ?? []).reduce((sum, l) => sum + l.amount, 0) : 0")
        expect(dialog()).toContain("payrollDeductionsShown: deductionsShown,")
        expect(route()).toContain("payrollDeductionsShown: typeof json?.payrollDeductionsShown === 'number' && Number.isFinite(json.payrollDeductionsShown) && json.payrollDeductionsShown >= 0 ? toMinor(json.payrollDeductionsShown) : null,")
        // Read in an order that never changes, so reading them again compares like with like.
        expect(code("lib/services/payroll-deduction.service.ts")).toContain('orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }]')
    })

    it("keeps each it took with the settlement", () => {
        expect(service()).toContain("payrollDeductions: preview.payrollDeductions.map(l => ({ source: l.source, sourceId: l.sourceId, label: l.label, amount: toMajor(l.amountMinor) })),")
    })

    it("shows each before Net in End contract and on the statement, named as on a payslip, and lists them in its email", () => {
        expect(route()).toContain("payrollDeductions: preview.payrollDeductions.map(l => ({ source: l.source, label: l.label, amount: toMajor(l.amountMinor) })),")
        expect(dialog()).toContain("{(settlement.payrollDeductions ?? []).map((l, i) => <DocLine key={i} label={payslipLineLabel(l, t, locale)} amount={money(l.amount)} minus />)}")
        expect(dialog().indexOf("settlement.payrollDeductions ?? []")).toBeLessThan(dialog().indexOf("<DocTotal label={t('settlement_net')}"))
        expect(statementRoute()).toContain("payrollDeductions: deductionsOf(settlement.payrollDeductions),")
        expect(statement()).toContain("{doc.payrollDeductions.map((l, i) => <DocLine key={i} label={payslipLineLabel(l, t, locale)} amount={money(l.amount)} minus />)}")
        expect(statement().indexOf("doc.payrollDeductions.map")).toBeLessThan(statement().indexOf("<DocTotal label={t('doc_net')}"))
        expect(email()).toContain("...deductionsOf(settlement.payrollDeductions).map(l => `Less ${deductionWords(l)}: ${l.amount.toFixed(2)}`),")
    })

    it("reads what a settlement kept, and says it in an email's words", () => {
        expect(deductionsOf([
            { source: "INCOME_TAX", sourceId: "tax", label: "Income tax", amount: 645.16, more: true },
            null, { nonsense: true }, "x",
            { source: 1, sourceId: "a", label: "A", amount: 1 },
            { source: "A", label: "A", amount: 1 },
            { source: "A", sourceId: "a", amount: 1 },
            { source: "A", sourceId: "a", label: "A", amount: "1" },
        ])).toEqual([
            { source: "INCOME_TAX", sourceId: "tax", label: "Income tax", amount: 645.16 },
        ])
        expect(deductionsOf(null)).toEqual([])
        expect(deductionWords({ source: "INCOME_TAX", label: "Income tax" })).toBe("income tax")
        expect(deductionWords({ source: "SOCIAL_INSURANCE", label: "Social insurance" })).toBe("social insurance")
        // The company's own, as it named it.
        expect(deductionWords({ source: "PAYROLL_DEDUCTION", label: "Union Fee" })).toBe("Union Fee")
    })
})
