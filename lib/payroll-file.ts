import { Workbook, type Row } from "exceljs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import type { Locale, TranslationKey } from "@/lib/translations"
import { personName, type PersonNames } from "@/lib/names"
import { toMajor, toMinor } from "@/lib/payroll"
import { payslipLineLabel } from "@/lib/payslip-line-label"
import type { LeaveSpan } from "@/lib/day-off-months"
import { offsetMsIn } from "@/lib/time"

/**
 * A month's payroll as an Excel file, in the page's language
 * (LATER_CHANGES_PLAN.md §7.84): the register on its first sheet, and each
 * person's deductions, line by line, on its second.
 *
 * Money is written as numbers and never with a minus: the column's heading
 * says which way it goes. What somebody typed, a name or a reason, is written
 * as text, which Excel never runs as a formula, whatever it starts with.
 * Server-side only (exceljs).
 */

export const PAYROLL_FILE_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

export type PayrollFileLine = {
    label: string
    source: string
    sourceId: string | null
    adjustmentDays: number | null
    leave: LeaveSpan | null
    amount: number
}

export type PayrollFilePerson = {
    user: PersonNames & { email: string }
    daysPaid: number
    earnings: number
    deductions: number
    net: number
    carried: number
    excluded: boolean
    exclusionReason: string | null
    emailedAt: Date | null
    /** Their deductions, in the order their payslip prints them. */
    deductionLines: PayrollFileLine[]
}

const MONEY = "#,##0.00"
const CENTRED = { horizontal: "center" } as const
const MONEY_COLUMNS = ["earnings", "deductions", "net", "carried"] as const

/** `timeZone` is the company's: a cell's time has no zone of its own. */
export async function buildPayrollFile(input: { people: PayrollFilePerson[]; locale: Locale; timeZone: string }): Promise<Buffer> {
    const { people, locale, timeZone } = input
    const dict = (locale === "ar" ? ar : en) as Record<string, string>
    const t = (key: TranslationKey) => dict[key] ?? key
    const rightToLeft = locale === "ar"
    const book = new Workbook()

    const register = book.addWorksheet(t("payroll_register"), { views: [{ rightToLeft, state: "frozen", xSplit: 1, ySplit: 1 }] })
    register.columns = [
        { header: t("name_label"), width: 30 },
        { header: t("email"), width: 32 },
        { header: t("payroll_days_paid"), width: 14, style: { alignment: CENTRED } },
        { header: t("payroll_earnings"), width: 16, style: { numFmt: MONEY } },
        { header: t("payroll_deductions"), width: 16, style: { numFmt: MONEY } },
        { header: t("payroll_net"), width: 16, style: { numFmt: MONEY } },
        { header: t("payroll_carried"), width: 18, style: { numFmt: MONEY } },
        { header: t("payroll_file_excluded"), width: 12, style: { alignment: CENTRED } },
        { header: t("payroll_file_exclusion_reason"), width: 32 },
        { header: t("payroll_file_emailed_at"), width: 22, style: { numFmt: "yyyy-mm-dd hh:mm" } },
    ]
    headings(register.getRow(1))
    for (const p of people) {
        register.addRow([
            personName(p.user, locale), p.user.email, p.daysPaid,
            ...MONEY_COLUMNS.map(column => p[column]),
            t(p.excluded ? "audit_value_true" : "audit_value_false"), p.exclusionReason,
            p.emailedAt && new Date(p.emailedAt.getTime() + offsetMsIn(p.emailedAt, timeZone)),
        ])
    }
    // Every money column has its total, under it. An excluded person is listed and not counted, as on the page.
    const counted = people.filter(p => !p.excluded)
    register.addRow([])
    bold(register.addRow([
        t("payroll_file_total"), null, null,
        // Added up in whole piastres, so it can't drift from the rows above it.
        ...MONEY_COLUMNS.map(column => toMajor(counted.reduce((sum, p) => sum + toMinor(p[column]), 0))),
    ]))
    if (counted.length < people.length) register.addRow([t("payroll_file_total_note")])

    const deductions = book.addWorksheet(t("payroll_deductions"), { views: [{ rightToLeft, state: "frozen", ySplit: 1 }] })
    deductions.columns = [
        { header: t("name_label"), width: 30 },
        { header: t("payroll_file_deduction"), width: 52 },
        { header: t("payroll_file_amount"), width: 16, style: { numFmt: MONEY } },
    ]
    headings(deductions.getRow(1))
    for (const p of people) {
        bold(deductions.addRow([personName(p.user, locale), p.excluded ? t("payroll_file_excluded") : null]))
        for (const line of p.deductionLines) deductions.addRow([null, payslipLineLabel(line, t, locale), line.amount])
        // The register's own figure for them, so the two sheets can't say two things.
        bold(deductions.addRow([null, t("payroll_file_subtotal"), p.deductions]))
        deductions.addRow([])
    }

    return Buffer.from(await book.xlsx.writeBuffer())
}

function headings(row: Row) {
    bold(row)
    row.alignment = CENTRED
}

function bold(row: Row) {
    row.font = { bold: true }
}
