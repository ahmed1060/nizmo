import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import {
    SALARY_ADVANCE_SOURCE, installmentAmount, paidBack, installmentLabel, installmentOfLabel, dueInstallment, nextPayrollMonth, balanceOf, inCardOrder,
    type AdvanceBalance,
} from "./salary-advance-repay"
import { installmentsOf } from "./salary-advance"
import { buildEntry, type PersonMonth } from "./register"
import { timelineForMonth, type EmploymentEventRow } from "./employment"
import { toMinor } from "./payroll"
import { payslipLineLabel } from "./payslip-line-label"
import { DEBT_RECOVERY_SOURCE } from "./debt-recovery"
import { countOf } from "./plural"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import type { TranslationKey } from "./translations"

/**
 * Paying back a salary advance (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance): which installment a month takes, its
 * line on the payslip, its words, and the profile's card. Made-up figures.
 */

const read = (file: string) => readFileSync(file, "utf8")
const tEn = (k: TranslationKey) => (en as Record<string, string>)[k]
const tAr = (k: TranslationKey) => (ar as Record<string, string>)[k]

const HIRED = { type: "HIRED", effectiveFrom: new Date(0) } as EmploymentEventRow
/** November 2026, 10,000.00 a month. */
const person = (over: Partial<PersonMonth> = {}): PersonMonth => ({
    userId: "u1",
    name: "Mona Fahmy",
    timeline: timelineForMonth([HIRED], 2026, 11, "Africa/Cairo"),
    rates: [{ fromDay: 1, monthlyMinor: toMinor(10_000) }],
    adjustments: [],
    ...over,
})
const SOCIAL = { id: "si", kind: "SOCIAL_INSURANCE" as const, name: null, basis: "PERCENT" as const, value: 10, sortOrder: 0 }
const advance = { id: "sa1", amountMinor: toMinor(10_000.01), months: 6, taken: 0, first: { year: 2026, month: 11 } }

describe("the installments", () => {
    it("are each the amount over the months, down to the piastre, the last taking the rounding, as asking showed them", () => {
        const asked = installmentsOf(toMinor(10_000.01), 6, { year: 2026, month: 11 }).map(i => i.amountMinor)
        expect([1, 2, 3, 4, 5, 6].map(n => installmentAmount(toMinor(10_000.01), 6, n))).toEqual(asked)
        expect(asked).toEqual([166666, 166666, 166666, 166666, 166666, 166671])
        expect(installmentAmount(toMinor(500), 1, 1)).toBe(toMinor(500))
    })

    it("come to what's paid back: so many of the even ones, and the whole once the last is taken", () => {
        expect(paidBack(toMinor(10_000.01), 6, 0)).toBe(0)
        expect(paidBack(toMinor(10_000.01), 6, 2)).toBe(333332)
        expect(paidBack(toMinor(10_000.01), 6, 5)).toBe(833330)
        expect(paidBack(toMinor(10_000.01), 6, 6)).toBe(toMinor(10_000.01))
    })

    it("are kept on the payslip in English, and read back from it", () => {
        expect(installmentLabel(3, 6)).toBe("Salary advance, installment 3 of 6")
        expect(installmentOfLabel("Salary advance, installment 3 of 6")).toEqual({ number: 3, of: 6 })
        expect(installmentOfLabel("Salary advance, installment 7 of 6")).toBeNull()
        expect(installmentOfLabel("Debt repayment")).toBeNull()
        expect(SALARY_ADVANCE_SOURCE).toBe("SALARY_ADVANCE")
    })
})

describe("which one a month takes", () => {
    it("is none before its first month", () => {
        expect(dueInstallment(advance, { year: 2026, month: 10 })).toBeNull()
        expect(dueInstallment(advance, { year: 2025, month: 12 })).toBeNull()
    })

    it("is the first in its first month, and the next one not taken after it", () => {
        expect(dueInstallment(advance, { year: 2026, month: 11 })).toEqual({ advanceId: "sa1", number: 1, of: 6, amountMinor: 166666 })
        expect(dueInstallment({ ...advance, taken: 5 }, { year: 2027, month: 4 })).toEqual({ advanceId: "sa1", number: 6, of: 6, amountMinor: 166671 })
    })

    it("moves on: a month after one that took none takes the one that wasn't taken", () => {
        // November and December approved without it: January takes the first.
        expect(dueInstallment(advance, { year: 2027, month: 1 })).toMatchObject({ number: 1, amountMinor: 166666 })
    })

    it("is none once all are taken", () => {
        expect(dueInstallment({ ...advance, taken: 6 }, { year: 2027, month: 5 })).toBeNull()
    })

    it("is due next in the month after the company's last approved, never before its first", () => {
        expect(nextPayrollMonth({ year: 2026, month: 11 }, null)).toEqual({ year: 2026, month: 11 })
        expect(nextPayrollMonth({ year: 2026, month: 11 }, { year: 2026, month: 10 })).toEqual({ year: 2026, month: 11 })
        expect(nextPayrollMonth({ year: 2026, month: 11 }, { year: 2026, month: 12 })).toEqual({ year: 2027, month: 1 })
        expect(nextPayrollMonth({ year: 2027, month: 3 }, { year: 2026, month: 12 })).toEqual({ year: 2027, month: 3 })
    })
})

describe("on the payslip", () => {
    const lines = (over: Partial<PersonMonth>) => buildEntry(person(over)).lines.map(l => [l.source, l.label, l.amountMinor / 100, l.sourceId ?? null])

    it("is a line under Deductions after the payroll deductions and before a debt's recovery", () => {
        const entry = buildEntry(person({
            payrollDeductions: [SOCIAL],
            advanceInstallments: [{ advanceId: "sa1", number: 3, of: 6, amountMinor: 166666 }],
            debts: [{ id: "d1", outstandingMinor: toMinor(500), dueDate: new Date("2026-10-01") }],
        }))
        expect(entry.lines.map(l => [l.source, l.label, l.amountMinor / 100, l.sourceId ?? null])).toEqual([
            ["SALARY", "Salary", 10_000, null],
            ["SOCIAL_INSURANCE", "Social insurance", 1_000, "si"],
            ["SALARY_ADVANCE", "Salary advance, installment 3 of 6", 1_666.66, "sa1"],
            [DEBT_RECOVERY_SOURCE, "Debt repayment", 500, "d1"],
        ])
        expect(entry.lines[2].kind).toBe("DEDUCTION")
        // Ordered after the payroll deductions, as the lines are sorted on the payslip.
        expect(entry.lines[2].sortOrder).toBeGreaterThan(entry.lines[1].sortOrder)
        expect(entry.lines[3].sortOrder).toBeGreaterThan(entry.lines[2].sortOrder)
        expect(entry.totals.netMinor).toBe(toMinor(10_000 - 1_000 - 1_666.66 - 500))
    })

    it("is a line each, in the order given", () => {
        expect(lines({ advanceInstallments: [
            { advanceId: "sa1", number: 6, of: 6, amountMinor: 166671 },
            { advanceId: "sa2", number: 1, of: 2, amountMinor: 50000 },
        ] }).slice(1)).toEqual([
            ["SALARY_ADVANCE", "Salary advance, installment 6 of 6", 1_666.71, "sa1"],
            ["SALARY_ADVANCE", "Salary advance, installment 1 of 2", 500, "sa2"],
        ])
    })

    it("is taken in full where the pay is less: the payslip pays 0 and carries the rest, and recovery takes nothing", () => {
        const entry = buildEntry(person({
            rates: [{ fromDay: 1, monthlyMinor: toMinor(1_000) }],
            advanceInstallments: [{ advanceId: "sa1", number: 1, of: 2, amountMinor: toMinor(1_500) }],
            debts: [{ id: "d1", outstandingMinor: toMinor(500), dueDate: new Date("2026-10-01") }],
        }))
        expect(entry.lines.map(l => [l.source, l.amountMinor / 100])).toEqual([["SALARY", 1_000], ["SALARY_ADVANCE", 1_500]])
        expect(entry.totals.netMinor).toBe(0)
        expect(entry.totals.carriedMinor).toBe(toMinor(500))
    })

    it("isn't on the payslip of someone left out of the month", () => {
        expect(lines({ exclusion: { reason: "On leave" }, advanceInstallments: [{ advanceId: "sa1", number: 1, of: 6, amountMinor: 166666 }] })
            .map(l => l[0])).toEqual(["SALARY"])
    })

    it("is said in the payslip's language and digits", () => {
        const line = { label: "Salary advance, installment 3 of 6", source: "SALARY_ADVANCE", sourceId: "sa1" }
        expect(payslipLineLabel(line, tEn, "en")).toBe("Salary advance, installment 3 of 6")
        expect(payslipLineLabel(line, tAr, "ar")).toBe("سلفة راتب، القسط ٣ من ٦")
        // A label that isn't an installment's is as kept.
        expect(payslipLineLabel({ label: "Bonus", source: "SALARY_ADVANCE" }, tAr, "ar")).toBe("Bonus")
    })
})

describe("the profile's card", () => {
    const repaying = { ...advance, approvedOn: "2026-11-28" }

    it("says what's paid back, what's left and the next installment, due the month after the last approved", () => {
        expect(balanceOf({ ...repaying, taken: 2 }, { year: 2026, month: 12 })).toEqual({
            id: "sa1", amountMinor: toMinor(10_000.01), months: 6, taken: 2, paidMinor: 333332, leftMinor: toMinor(10_000.01) - 333332,
            approvedOn: "2026-11-28", repaid: false, next: { year: 2027, month: 1, number: 3, amountMinor: 166666 },
            // Settling early and moving the next installment (§7.5, step 5a): lib/salary-advance-manage.test.ts.
            settled: null, moveTo: expect.any(Array), atEnd: null, owed: false,
        })
    })

    it("has no next once repaid, and nothing left", () => {
        expect(balanceOf({ ...repaying, taken: 6 }, { year: 2027, month: 4 })).toMatchObject({ repaid: true, leftMinor: 0, paidMinor: toMinor(10_000.01), next: null })
    })

    it("lists those being paid back first, then those repaid, the latest approved first in each", () => {
        const b = (id: string, approvedOn: string, repaid: boolean) => ({ id, approvedOn, repaid }) as AdvanceBalance
        // c, repaid, is the latest approved of all, and still comes after those being paid back.
        expect(inCardOrder([b("a", "2026-01-10", true), b("b", "2026-11-28", false), b("c", "2026-12-15", true), b("d", "2026-12-01", false)]).map(x => x.id))
            .toEqual(["d", "b", "c", "a"])
    })

    it("words, in both languages", () => {
        expect(tEn("salary_advance_card_of")).toBe("Salary advance of {amount} EGP")
        expect(tAr("salary_advance_card_of")).toBe("سلفة راتب بمبلغ {amount} ج.م")
        expect([tEn("salary_advance_repaying"), tEn("salary_advance_repaid")]).toEqual(["Being paid back", "Repaid"])
        expect([tAr("salary_advance_repaying"), tAr("salary_advance_repaid")]).toEqual(["قيد السداد", "مسدَّدة"])
        expect([tEn("salary_advance_approved_on"), tEn("salary_advance_paid_back"), tEn("salary_advance_left"), tEn("salary_advance_next")])
            .toEqual(["Approved on", "Paid back", "Left", "Next installment"])
        expect([tAr("salary_advance_approved_on"), tAr("salary_advance_paid_back"), tAr("salary_advance_left"), tAr("salary_advance_next")])
            .toEqual(["تاريخ الموافقة", "المسدَّد", "المتبقي", "القسط التالي"])
        expect(tEn("salary_advance_paid_back_value").replace("{amount}", "3,333.32").replace("{n}", "2").replace("{count}", countOf(tEn, "en", 6, "installments")))
            .toBe("3,333.32 EGP, 2 of 6 installments")
        expect(countOf(tEn, "en", 1, "installments")).toBe("1 installment")
        expect(tAr("salary_advance_paid_back_value").replace("{amount}", "٣٬٣٣٣٫٣٢").replace("{n}", "٢").replace("{count}", countOf(tAr, "ar", 6, "installments")))
            .toBe("٣٬٣٣٣٫٣٢ ج.م، ٢ من ٦ أقساط")
        expect([1, 2, 12].map(n => countOf(tAr, "ar", n, "installments"))).toEqual(["قسط واحد", "قسطين", "١٢ قسطًا"])
        expect(tEn("salary_advance_next_value")).toBe("{amount} EGP, {month} payroll")
        expect(tAr("salary_advance_next_value")).toBe("{amount} ج.م، رواتب {month}")
        expect(tEn("payslip_line_salary_advance")).toBe("Salary advance, installment {n} of {m}")
        expect(tAr("payslip_line_salary_advance")).toBe("سلفة راتب، القسط {n} من {m}")
    })

    it("the audit log's words for what approving a month took", () => {
        expect([tEn("audit_field_salaryAdvances"), tEn("audit_field_installments"), tEn("audit_field_repaid")]).toEqual(["Salary advances", "Installments taken", "Repaid"])
        expect([tAr("audit_field_salaryAdvances"), tAr("audit_field_installments"), tAr("audit_field_repaid")]).toEqual(["سُلف الراتب", "الأقساط المحصَّلة", "المسدَّدة"])
    })
})

describe("the wiring", () => {
    const profile = () => read("components/EmployeeProfileForm.tsx")
    const card = () => read("components/profile/SalaryAdvancesCard.tsx")
    const route = () => read("app/api/users/[id]/salary-advances/route.ts")

    it("shows the card on the profile where their salary is shown, under Payroll deductions, one's own too", () => {
        expect(profile()).toMatch(/\{access\.salary && <PersonDeductionsCard userId=\{userId\} own=\{own\} change=\{false\} \/>\}\s*\{\/\*[^}]*\*\/\}\s*\{access\.salary && <SalaryAdvancesCard userId=\{userId\} \/>\}/)
        // And on the form, which one's own profile opens.
        expect(profile()).toMatch(/\{access\.salary && <PersonDeductionsCard userId=\{userId\} own=\{own\} change=\{access\.changeSalary\} \/>\}\s*\{\/\*[^}]*\*\/\}\s*\{access\.salary && <SalaryAdvancesCard userId=\{userId\} \/>\}/)
    })

    it("asks its own route, which is asked what their salary is asked", () => {
        expect(card()).toContain("`/api/users/${encodeURIComponent(userId)}/salary-advances`")
        expect(route()).toContain('if (!sessionHasModule(session, "PAYROLL")) return ApiResponse.forbidden()')
        expect(route()).toContain("if (!PAID.includes(person.role)) return ApiResponse.forbidden()")
        expect(route()).toContain('if (!can(session.user, "salary.view") || !can(session.user, "salary.view", target)) return ApiResponse.forbidden()')
        expect(route()).toContain('if (!await verifyResourceAccess(session, userId, "USER", "salary.view")) return ApiResponse.forbidden()')
    })

    it("says each line in the page's language on the Payroll page and the payslip", () => {
        expect(read("app/(dashboard)/dashboard/payroll/page.tsx")).toContain("label: payslipLineLabel(line, t, locale),")
        const slip = read("app/(dashboard)/dashboard/documents/payslip/[id]/page.tsx")
        expect(slip).toContain("label={payslipLineLabel(l, t, locale)} amount={money(l.amount)} />)}")
        expect(slip).toContain("label={payslipLineLabel(l, t, locale)} amount={money(l.amount)} minus={l.amount !== 0} />)}")
    })
})
