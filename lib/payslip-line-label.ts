import { countOf } from "@/lib/plural"
import type { Locale, TranslationKey } from "@/lib/translations"
import { PAYROLL_DEDUCTION_SOURCES } from "@/lib/payroll-deductions"
import { installmentOfLabel, SALARY_ADVANCE_SOURCE } from "@/lib/salary-advance-repay"
import { EXPENSE_SOURCE } from "@/lib/expense-payslip"

/**
 * What a payslip line is called, in the page's language, where Nizmo named
 * it: attendance's lines by their category, and income tax and social
 * insurance (LATER_CHANGES_PLAN.md §7.12, PR 440), and a salary advance's
 * installment, its numbers in the page's digits (§7.5, step 4), or, settled
 * early by payroll, the installments from and to it took (step 5a, PR 454). Everything
 * Expenses paid back too (§7.25, 25b-2). Everything
 * else as it was stored, which for a company's own deduction is the name it
 * gave it.
 */
export function payslipLineLabel(
    line: { label: string; source?: string | null; sourceId?: string | null; adjustmentDays?: number | null },
    t: (key: TranslationKey) => string,
    locale: Locale = "en",
): string {
    if (line.source === SALARY_ADVANCE_SOURCE) {
        const of = installmentOfLabel(line.label)
        if (!of) return line.label
        const digits = (n: number) => n.toLocaleString(locale === "ar" ? "ar-EG" : "en-GB")
        if (of.to) return t("payslip_line_salary_advance_rest").replace("{n}", digits(of.number)).replace("{to}", digits(of.to)).replace("{m}", digits(of.of)) || line.label
        return t("payslip_line_salary_advance").replace("{n}", digits(of.number)).replace("{m}", digits(of.of)) || line.label
    }
    if (line.source === EXPENSE_SOURCE) return t("payslip_line_expenses") || line.label
    if (line.source === "ATTENDANCE" && line.sourceId) return t(`attpay_line_${line.sourceId}` as TranslationKey) || line.label
    if (line.source === PAYROLL_DEDUCTION_SOURCES.INCOME_TAX) return t("payslip_line_income_tax") || line.label
    if (line.source === PAYROLL_DEDUCTION_SOURCES.SOCIAL_INSURANCE) return t("payslip_line_social_insurance") || line.label
    const days = line.adjustmentDays
    if (days != null) {
        return t("adj_payslip_with_days")
            .replace("{days}", () => countOf(t, locale, days, "days"))
            .replace("{label}", () => line.label)
    }
    return line.label
}
