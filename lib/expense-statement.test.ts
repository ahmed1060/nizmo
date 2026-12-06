import { Workbook } from "exceljs"
import { describe, expect, it } from "vitest"
import { expenseStatementGroups, type ExpenseStatement, type ExpenseStatementRow } from "@/lib/expense-statement"
import { writeExpenseStatement } from "@/lib/expense-statement-excel"
import { ar } from "@/lib/translations/ar"

describe("the expense statement workbook", () => {
    it("uses the same groups and totals, with numeric money, dates and Arabic headings", async () => {
        const claim: ExpenseStatementRow = {
            id: "1", day: "2025-11-01", person: "منى", name: "Car trip", details: "من المكتب", status: "PAID", amountMinor: 1050,
        }
        const groups = expenseStatementGroups([
            { ...claim, savedName: "أجرة تاكسي" },
            { ...claim, id: "2", name: "اجرة  تاكسي", day: "2025-11-02", status: "WAITING", amountMinor: 120 },
        ])
        expect(groups).toMatchObject([{ name: "أجرة تاكسي", totalMinor: 1170 }])
        const statement: ExpenseStatement = {
            company: { name: "Office", nameAr: "المكتب", logoUrl: null }, scope: "team",
            period: { from: "2025-11-01", to: "2025-11-30" }, issuedOn: "2025-12-01",
            groups, count: 2, totalMinor: 1170,
        }
        const file = new Workbook()
        writeExpenseStatement(file, statement, key => ar[key], "ar")
        const readBack = new Workbook()
        await readBack.xlsx.load(await file.xlsx.writeBuffer())
        const [summary, lines] = readBack.worksheets
        expect(summary.name).toBe(ar.expense_statement_summary)
        expect(summary.views[0].rightToLeft).toBe(true)
        expect(summary.getCell("C8").value).toBe(11.70)
        expect(summary.getCell("B9").value).toBe(2)
        expect(summary.getCell("C9").value).toBe(11.70)
        expect(lines.views[0].rightToLeft).toBe(true)
        expect(lines.getCell("A2").value).toBe(groups[0].name)
        expect(lines.getCell("B2").value).toEqual(new Date("2025-11-01T00:00:00Z"))
        expect(lines.getCell("F2").value).toBe(10.50)
        expect(lines.getCell("F3").value).toBe(1.20)
    })
})
