import { beforeEach, describe, expect, it, vi } from "vitest"
import { Workbook, type Worksheet } from "exceljs"
import { buildPayrollFile, type PayrollFileLine, type PayrollFilePerson } from "./payroll-file"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * The payroll download as an Excel file (LATER_CHANGES_PLAN.md §7.84), read
 * back as whoever opens it does. Every name and amount here is made up.
 */

const line = (fields: Partial<PayrollFileLine> & { label: string; amount: number }): PayrollFileLine =>
    ({ source: "MANUAL", sourceId: null, adjustmentDays: null, leave: null, ...fields })

const person = (fields: Partial<PayrollFilePerson> = {}): PayrollFilePerson => ({
    user: { firstName: "Mona", lastName: "Fahmy", firstNameAr: "منى", lastNameAr: "فهمي", email: "mona@example.com" },
    daysPaid: 30, earnings: 10000, deductions: 1250.5, net: 8749.5, carried: 0,
    excluded: false, exclusionReason: null, emailedAt: null,
    deductionLines: [
        line({ label: "Income tax", source: "INCOME_TAX", amount: 1000.25 }),
        line({ label: "Broken screen", amount: 250.25 }),
    ],
    ...fields,
})
const OMAR = person({
    user: { firstName: "Omar", lastName: "Adel", email: "omar@example.com" },
    daysPaid: 3, earnings: 300.1, deductions: 500.2, net: 0, carried: 200.1,
    deductionLines: [line({ label: "Day off deduction", source: "DAY_OFF", sourceId: "r1", leave: { from: "2026-12-06", to: "2026-12-07" }, amount: 500.2 })],
})
const NADA = person({
    user: { firstName: "Nada", lastName: "Samir", email: "nada@example.com" },
    earnings: 7000, deductions: 70, net: 6930, excluded: true, exclusionReason: "Paid by hand",
    deductionLines: [line({ label: "Social insurance", source: "SOCIAL_INSURANCE", amount: 70 })],
})

async function sheets(people: PayrollFilePerson[], locale: "en" | "ar" = "en") {
    const book = new Workbook()
    await book.xlsx.load(await buildPayrollFile({ people, locale, timeZone: "Africa/Cairo" }) as any)
    return book.worksheets
}
const rows = (sheet: Worksheet, columns: number) =>
    Array.from({ length: sheet.rowCount }, (_, i) => Array.from({ length: columns }, (_, c) => sheet.getCell(i + 1, c + 1).value))

describe("the register's sheet", () => {
    it("has a row each, with money as numbers", async () => {
        const [register] = await sheets([person({ emailedAt: new Date("2026-12-31T22:30:00Z") })])
        expect(register.name).toBe("Payroll register")
        expect(rows(register, 10).slice(0, 2)).toEqual([
            ["Name", "Email", "Days paid", "Earnings", "Deductions", "Net", "Carried as debt", "Excluded", "Exclusion reason", "Payslip sent at"],
            // Sent at half past midnight where the company is.
            ["Mona Fahmy", "mona@example.com", 30, 10000, 1250.5, 8749.5, 0, "No", null, new Date("2027-01-01T00:30:00Z")],
        ])
        expect(register.getCell("D2").numFmt).toBe("#,##0.00")
    })

    it("totals every money column under it, to the piastre", async () => {
        const [register] = await sheets([person(), OMAR])
        expect(rows(register, 10)[4]).toEqual(["Total", null, null, 10300.1, 1750.7, 8749.5, 200.1, null, null, null])
        expect(register.rowCount).toBe(5)
    })

    it("lists an excluded person, leaves them out of every total, and says so", async () => {
        const [register] = await sheets([person(), NADA])
        const read = rows(register, 9)
        expect(read[2]).toEqual(["Nada Samir", "nada@example.com", 30, 7000, 70, 6930, 0, "Yes", "Paid by hand"])
        expect(read[4].slice(0, 7)).toEqual(["Total", null, null, 10000, 1250.5, 8749.5, 0])
        expect(read[5][0]).toBe(en.payroll_file_total_note)
    })
})

describe("the deductions' sheet", () => {
    it("has each person, their deductions line by line, then a subtotal that is the register's figure", async () => {
        const [register, deductions] = await sheets([person(), OMAR])
        expect(deductions.name).toBe("Deductions")
        expect(rows(deductions, 3)).toEqual([
            ["Name", "Deduction", "Amount"],
            ["Mona Fahmy", null, null],
            [null, "Income tax", 1000.25],
            [null, "Broken screen", 250.25],
            [null, "Subtotal", 1250.5],
            [null, null, null],
            ["Omar Adel", null, null],
            [null, "Day off deduction, 6 December to 7 December", 500.2],
            [null, "Subtotal", 500.2],
        ])
        expect(deductions.getCell("C5").value).toBe(register.getCell("E2").value)
        expect(deductions.getCell("C9").value).toBe(register.getCell("E3").value)
    })

    it("keeps somebody with none, at nothing, and marks an excluded person", async () => {
        const [, deductions] = await sheets([person({ deductions: 0, net: 10000, deductionLines: [] }), NADA])
        const read = rows(deductions, 3)
        expect(read.slice(1, 3)).toEqual([["Mona Fahmy", null, null], [null, "Subtotal", 0]])
        expect(read[4]).toEqual(["Nada Samir", "Excluded", null])
    })
})

describe("the file's language", () => {
    it("is Arabic from an Arabic page, from right to left, with Arabic names and lines", async () => {
        const [register, deductions] = await sheets([person(), OMAR], "ar")
        expect([register.name, deductions.name]).toEqual([ar.payroll_register, ar.payroll_deductions])
        expect([register, deductions].map(s => s.views[0].rightToLeft)).toEqual([true, true])
        expect(rows(register, 10)[0]).toEqual([
            ar.name_label, ar.email, ar.payroll_days_paid, ar.payroll_earnings, ar.payroll_deductions, ar.payroll_net, ar.payroll_carried,
            ar.payroll_file_excluded, ar.payroll_file_exclusion_reason, ar.payroll_file_emailed_at,
        ])
        // Somebody with no Arabic name keeps the one they have.
        expect([register.getCell("A2").value, register.getCell("A3").value, register.getCell("A5").value]).toEqual(["منى فهمي", "Omar Adel", "الإجمالي"])
        // What Nizmo named is in Arabic; what a person wrote is as they wrote it.
        expect([deductions.getCell("B3").value, deductions.getCell("B4").value, deductions.getCell("B5").value]).toEqual([ar.payslip_line_income_tax, "Broken screen", "الإجمالي الفرعي"])
    })

    it("reads from left to right in English", async () => {
        expect((await sheets([person()])).map(s => !!s.views[0].rightToLeft)).toEqual([false, false])
    })
})

describe("what somebody typed", () => {
    it("is text, never a formula", async () => {
        const typed = "=cmd|' /c calc'!A0"
        const [register, deductions] = await sheets([person({
            user: { firstName: typed, lastName: "", email: "+1@example.com" }, excluded: true, exclusionReason: "-5",
            deductionLines: [line({ label: "@SUM(A1:A9)", amount: 1250.5 })],
        })])
        const cells = [register.getCell("A2"), register.getCell("B2"), register.getCell("I2"), deductions.getCell("A2"), deductions.getCell("B3")]
        expect(cells.map(c => c.value)).toEqual([typed, "+1@example.com", "-5", typed, "@SUM(A1:A9)"])
        expect(cells.map(c => c.formula)).toEqual(cells.map(() => undefined))
    })
})

// --- what the service reads for it ----------------------------------------------

const run = { current: null as any }
const asked: any[] = []
vi.mock("@/lib/prisma", () => ({
    prisma: {
        payrollRun: { findUnique: async (query: any) => { asked.push(query); return run.current } },
        company: { findUnique: async () => ({ timezone: "Africa/Cairo" }) },
        systemSettings: { findUnique: async () => null },
    },
}))
vi.mock("@/lib/email", () => ({ sendPlainEmail: async () => "SENT" }))

describe("the month's file", () => {
    beforeEach(() => {
        asked.length = 0
        run.current = {
            status: "DRAFT", approvedAt: null,
            payslips: [{
                user: person().user, daysPaid: 30, earningsAmount: "10000.00", deductionsAmount: "250.25", netAmount: "9749.75", carriedAmount: "0.00",
                excluded: false, exclusionReason: null, emailedAt: null,
                lines: [{ kind: "DEDUCTION", label: "Late", source: "MANUAL", sourceId: null, adjustmentDays: "0.5", amount: "250.25", sortOrder: 2 }],
            }],
        }
    })
    const file = async (locale: "en" | "ar") => (await import("./services/payroll-delivery.service")).PayrollDeliveryService.exportFile("c1", 2026, 9, locale)

    it("says its month, its status and its language in its name", async () => {
        expect((await file("en")).filename).toBe("payroll_2026-09_draft_en.xlsx")
        run.current.status = "APPROVED"
        expect((await file("ar")).filename).toBe("payroll_2026-09_approved_ar.xlsx")
    })

    it("holds the stored payslips, their deductions in the payslip's order", async () => {
        const { body } = await file("en")
        expect(asked[0].where).toEqual({ companyId_month_year: { companyId: "c1", month: 9, year: 2026 } })
        expect(asked[0].include.payslips.include.lines).toEqual({ where: { kind: "DEDUCTION" }, orderBy: { sortOrder: "asc" } })
        const book = new Workbook()
        await book.xlsx.load(body as any)
        const [register, deductions] = book.worksheets
        expect(rows(register, 7)[1]).toEqual(["Mona Fahmy", "mona@example.com", 30, 10000, 250.25, 9749.75, 0])
        expect(rows(deductions, 3)[3]).toEqual([null, "Subtotal", 250.25])
        expect(String(deductions.getCell("B3").value)).toMatch(/^Late \(.*0\.5.*\)$/)
    })

    it("is refused for a month with no payroll", async () => {
        run.current = null
        await expect(file("en")).rejects.toThrow("RUN_NOT_FOUND")
    })
})
