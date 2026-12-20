import { Workbook } from "exceljs"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { countedCharges, expenseStatementGroups, summaryGroups, type ExpenseStatement, type ExpenseStatementRow } from "@/lib/expense-statement"
import { writeExpenseStatement } from "@/lib/expense-statement-excel"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"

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

    it("lists a rejected expense but leaves it out of every total, as it was never owed (the owner, 10 December)", () => {
        const claim: ExpenseStatementRow = { id: "1", day: "2025-11-01", person: "Mona", name: "Taxi", details: null, status: "APPROVED", amountMinor: 5000 }
        const groups = expenseStatementGroups([
            claim,
            { ...claim, id: "2", status: "REJECTED", amountMinor: 1200 },
            { ...claim, id: "3", status: "WAITING", amountMinor: 300 },
            { ...claim, id: "4", status: "PAID", amountMinor: 200 },
        ])
        expect(groups).toHaveLength(1)
        expect(groups[0].rows.map(r => r.id)).toEqual(["1", "2", "3", "4"])
        expect(groups[0].totalMinor).toBe(5500)
        // A name with only rejected ones is still listed, at nothing.
        expect(expenseStatementGroups([{ ...claim, status: "REJECTED" }])[0].totalMinor).toBe(0)
    })

    it("counts only the charges a total counts, and leaves a name with nothing counted out of the totals table", async () => {
        const claim: ExpenseStatementRow = { id: "1", day: "2025-11-01", person: "Mona", name: "Taxi", details: null, status: "APPROVED", amountMinor: 5000 }
        const groups = expenseStatementGroups([
            claim,
            { ...claim, id: "2", status: "REJECTED" },
            { ...claim, id: "3", name: "Hotel", status: "REJECTED", amountMinor: 120000 },
        ])
        expect(groups.map(g => [g.name, countedCharges(g)])).toEqual([["Taxi", 1], ["Hotel", 0]])
        expect(summaryGroups(groups).map(g => g.name)).toEqual(["Taxi"])
        // The file's summary says the same: Taxi with one charge, the total with one, and the note.
        const file = new Workbook()
        writeExpenseStatement(file, {
            company: { name: "Office", nameAr: null, logoUrl: null }, scope: "company",
            period: { from: "2025-11-01", to: "2025-11-30" }, issuedOn: "2025-12-01", groups, count: 3, totalMinor: 5000,
        }, key => en[key], "en")
        const readBack = new Workbook()
        await readBack.xlsx.load(await file.xlsx.writeBuffer())
        const summary = readBack.worksheets[0]
        expect([summary.getCell("A8").value, summary.getCell("B8").value]).toEqual(["Taxi", 1])
        expect([summary.getCell("A9").value, summary.getCell("B9").value]).toEqual([en.expense_statement_total, 1])
        expect(summary.getCell("A10").value).toBe(en.expense_statement_total_note)
    })
})

describe("the expense statement's words and page", () => {
    it("says its scope without a middle dot, without changing other copy (review on PR 493)", async () => {
        const { en } = await import("@/lib/translations/en")
        for (const words of [en, ar]) {
            expect(Object.entries(words).filter(([key, value]) => key !== "portal_statement_print_heading" && typeof value === "string" && value.includes(" · "))).toEqual([])
        }
        expect(en.expense_statement_company).toBe("The company's expenses, every status")
        expect(en.expense_statement_team).toBe("Their team's expenses and their own, every status")
    })

    it("prints with the client statement's own word, Print (review on PR 493)", () => {
        const page = readFileSync("app/(dashboard)/dashboard/costs/expenses/statement/page.tsx", "utf8")
        expect(page).toContain("t('doc_print')")
        expect(page).not.toContain("expense_statement_print")
    })

    it("says under the total that rejected expenses aren't counted", () => {
        const sheet = readFileSync("components/expenses/ExpenseStatementSheet.tsx", "utf8")
        expect(sheet).toContain("t('expense_statement_total_note')")
    })
})
