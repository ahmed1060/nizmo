import type { Workbook } from "exceljs"
import { companyNameIn } from "@/lib/company-name"
import { STATUS_KEYS } from "@/lib/expenses"
import { toMajor } from "@/lib/payroll"
import { countedCharges, summaryGroups, type ExpenseStatement } from "@/lib/expense-statement"
import type { Locale, TranslationKey } from "@/lib/translations"

/** Build from the displayed statement so Excel and print share the same rows. */
export function writeExpenseStatement(workbook: Workbook, statement: ExpenseStatement, t: (key: TranslationKey) => string, locale: Locale) {
    const scope = t(statement.scope === "team" ? "expense_statement_team" : "expense_statement_company")
    const rightToLeft = locale === "ar"
    const summary = workbook.addWorksheet(t("expense_statement_summary"), { views: [{ rightToLeft }] })
    summary.columns = [{ width: 34 }, { width: 24 }, { width: 22 }]
    summary.addRow([companyNameIn(locale, statement.company)]).font = { bold: true }
    summary.addRow([t("doc_period"), statement.period.from, statement.period.to])
    summary.addRow([t("statement_issued_on"), statement.issuedOn])
    summary.addRow([t("expense_statement_scope"), scope])
    summary.addRow([t("expense_statement_currency"), t("egp")])
    summary.addRow([])
    summary.addRow([t("statement_col_cost_name"), t("statement_col_count"), t("expense_statement_claimed")]).font = { bold: true }
    const counted = summaryGroups(statement.groups)
    for (const group of counted) summary.addRow([group.name, countedCharges(group), toMajor(group.totalMinor)])
    summary.addRow([t("expense_statement_total"), counted.reduce((sum, group) => sum + countedCharges(group), 0), toMajor(statement.totalMinor)]).font = { bold: true }
    // Rejected ones are listed on the other sheet but in no total, as on the statement (the owner, 10 December).
    if (statement.groups.some(g => g.rows.some(r => r.status === "REJECTED"))) summary.addRow([t("expense_statement_total_note")])
    summary.getColumn(3).numFmt = "0.00"

    const lines = workbook.addWorksheet(t("costs_tab_expenses"), { views: [{ rightToLeft, state: "frozen", ySplit: 1 }] })
    lines.columns = [
        { header: t("statement_col_cost_name"), width: 28 },
        { header: t("expenses_col_date"), width: 15, style: { numFmt: "yyyy-mm-dd" } },
        { header: t("expenses_col_person"), width: 26 },
        { header: t("expense_statement_details"), width: 42 },
        { header: t("expenses_col_status"), width: 24 },
        { header: t("expense_statement_claimed"), width: 22, style: { numFmt: "0.00" } },
    ]
    lines.getRow(1).font = { bold: true }
    lines.autoFilter = { from: "A1", to: "F1" }
    for (const group of statement.groups) {
        for (const row of group.rows) {
            lines.addRow([group.name, new Date(`${row.day}T00:00:00Z`), row.person, row.details, t(STATUS_KEYS[row.status]), toMajor(row.amountMinor)])
        }
    }
}
