import { countOf } from "@/lib/plural"
import type { Locale, TranslationKey } from "@/lib/translations"
import { PAYROLL_DEDUCTION_SOURCES } from "@/lib/payroll-deductions"
import { installmentOfLabel, SALARY_ADVANCE_SOURCE } from "@/lib/salary-advance-repay"
import { EXPENSE_SOURCE } from "@/lib/expense-payslip"
import { DEBT_RECOVERY_SOURCE, recoveryLabel } from "@/lib/debt-recovery"
import { daysText } from "@/lib/day-off-window"
import type { LeaveSpan } from "@/lib/day-off-months"

/** What leave taken out of salary is kept as, in English as every line is: which days are read from its request. */
export const DAY_OFF_LINE_LABEL = "Day off deduction"

/** A leave deduction's reason as it was kept before (LATER_CHANGES_PLAN.md §7.68), with its request's id, which means nothing to anyone. */
const WITH_REQUEST_ID = /^Day off deduction for request #\S+$/

/** A kept reason or label, a leave deduction's without its request's id. */
export function withoutRequestId(text: string): string
export function withoutRequestId(text: string | null): string | null
export function withoutRequestId(text: string | null): string | null {
    return text !== null && WITH_REQUEST_ID.test(text.trim()) ? DAY_OFF_LINE_LABEL : text
}

type Translate = (key: TranslationKey) => string

/** "Day off deduction, 25 December to 31 December": leave taken out of salary, with the days it's for where they're known. */
function leaveLabel(leave: LeaveSpan | null | undefined, t: Translate, locale: Locale): string {
    if (!leave) return t("payslip_line_day_off")
    return daysText(t, locale, leave, leave.from === leave.to ? "payslip_line_day_off_on" : "payslip_line_day_off_dates")
}

/**
 * What Nizmo itself called a bonus or deduction (LATER_CHANGES_PLAN.md
 * §7.68), in the page's language, or null where a person wrote its reason,
 * which stays as they wrote it: leave taken out of salary, a task's lateness
 * penalty, and one with no reason.
 */
function ownLabel(text: string, leave: LeaveSpan | null | undefined, t: Translate, locale: Locale): string | null {
    switch (withoutRequestId(text)) {
        case DAY_OFF_LINE_LABEL: return leaveLabel(leave, t, locale)
        case "Lateness Penalty Deduction": return t("task_penalty_title")
        case "Bonus": return t("settlement_bonus")
        case "Deduction": return t("settlement_deduction")
        default: return null
    }
}

/** A bonus or deduction's reason as a list shows it: Nizmo's own in the page's language, a person's as they wrote it. */
export function adjustmentReason(adj: { reason?: string | null; leave?: LeaveSpan | null }, t: Translate, locale: Locale = "en"): string | null {
    return adj.reason ? ownLabel(adj.reason, adj.leave, t, locale) ?? adj.reason : null
}

/**
 * What a payslip line is called, in the page's language, where Nizmo named
 * it: the salary, with its days for part of a month, leave taken out of it
 * with the days it's for, a debt paid back, and a bonus or deduction with no
 * reason written (§7.68); attendance's lines by their category, and income
 * tax and social insurance (LATER_CHANGES_PLAN.md §7.12, PR 440), and a salary advance's
 * installment, its numbers in the page's digits (§7.5, step 4), or, settled
 * early by payroll, the installments from and to it took (step 5a, PR 454). Everything
 * Expenses paid back too (§7.25, 25b-2). Everything
 * else as it was stored, which for a company's own deduction is the name it
 * gave it.
 */
export function payslipLineLabel(
    line: { label: string; source?: string | null; sourceId?: string | null; adjustmentDays?: number | null; leave?: LeaveSpan | null },
    t: (key: TranslationKey) => string,
    locale: Locale = "en",
): string {
    const digits = (n: number) => n.toLocaleString(locale === "ar" ? "ar-EG" : "en-GB")
    if (line.source === SALARY_ADVANCE_SOURCE) {
        const of = installmentOfLabel(line.label)
        if (!of) return line.label
        if (of.to) return t("payslip_line_salary_advance_rest").replace("{n}", digits(of.number)).replace("{to}", digits(of.to)).replace("{m}", digits(of.of)) || line.label
        return t("payslip_line_salary_advance").replace("{n}", digits(of.number)).replace("{m}", digits(of.of)) || line.label
    }
    if (line.source === EXPENSE_SOURCE) return t("payslip_line_expenses") || line.label
    if (line.source === "ATTENDANCE" && line.sourceId) return t(`attpay_line_${line.sourceId}` as TranslationKey) || line.label
    if (line.source === PAYROLL_DEDUCTION_SOURCES.INCOME_TAX) return t("payslip_line_income_tax") || line.label
    if (line.source === PAYROLL_DEDUCTION_SOURCES.SOCIAL_INSURANCE) return t("payslip_line_social_insurance") || line.label
    if (line.source === "SALARY") {
        if (line.label === "Salary") return t("salary_label") || line.label
        // "Salary, days 6–31", as lib/register.ts names part of a month.
        const part = /^Salary, days (\d+)–(\d+)$/.exec(line.label)
        if (!part) return line.label
        const [from, to] = [Number(part[1]), Number(part[2])]
        return t(from === to ? "payslip_line_salary_day" : "payslip_line_salary_days").replace("{from}", digits(from)).replace("{to}", digits(to)) || line.label
    }
    if (line.source === DEBT_RECOVERY_SOURCE) return t(line.label === recoveryLabel(true) ? "payslip_line_debt_part" : "payslip_line_debt") || line.label
    if (line.source === "DAY_OFF") return leaveLabel(line.leave, t, locale) || withoutRequestId(line.label)
    // The company's own deduction is called what the company called it, "Deduction" too.
    const label = (line.source === PAYROLL_DEDUCTION_SOURCES.OTHER ? null : ownLabel(line.label, line.leave, t, locale)) || line.label
    const days = line.adjustmentDays
    if (days != null) {
        return t("adj_payslip_with_days")
            .replace("{days}", () => countOf(t, locale, days, "days"))
            .replace("{label}", () => label)
    }
    return label
}

/**
 * A bonus or deduction a final settlement took (LATER_CHANGES_PLAN.md §7.47):
 * its reason, or the word for it, and its days where it was recorded in days,
 * as a payslip names it.
 */
export function settlementAdjustmentLabel(
    line: { type: string; reason?: string | null; days?: number | null; leave?: LeaveSpan | null },
    t: (key: TranslationKey) => string,
    locale: Locale = "en",
): string {
    const reason = line.reason?.trim()
    const label = (reason && (ownLabel(reason, line.leave, t, locale) ?? reason)) || t(line.type === "BONUS" ? "settlement_bonus" : "settlement_deduction")
    const days = line.days
    if (days == null) return label
    return t("adj_payslip_with_days")
        .replace("{days}", () => countOf(t, locale, days, "days"))
        .replace("{label}", () => label)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const isSpan = (v: unknown): v is LeaveSpan => !!v && DAY.test(String((v as LeaveSpan).from)) && DAY.test(String((v as LeaveSpan).to))

/** A settlement's kept bonuses and deductions, read back, leaving out anything malformed. */
export function settlementAdjustmentsOf(stored: unknown): { type: "BONUS" | "DEDUCTION"; reason: string | null; days: number | null; amount: number; leave?: LeaveSpan }[] {
    if (!Array.isArray(stored)) return []
    return stored
        .filter(a => !!a && (a.type === "BONUS" || a.type === "DEDUCTION") && typeof a.amount === "number" && Number.isFinite(a.amount))
        .map(a => ({
            type: a.type,
            reason: typeof a.reason === "string" ? withoutRequestId(a.reason) : null,
            days: typeof a.days === "number" && Number.isFinite(a.days) ? a.days : null,
            amount: a.amount,
            ...(isSpan(a.leave) ? { leave: { from: a.leave.from, to: a.leave.to } } : {}),
        }))
}
