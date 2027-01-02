import { Workbook } from "exceljs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import type { Locale } from "@/lib/translations"
import { faultOf, shownAsSent, type AsSent, type DamagedRecord } from "@/lib/attendance/refused-scans"
import { offsetMsIn } from "@/lib/time"

/**
 * The damaged records an office's agent sent, as an Excel sheet
 * (ATTENDANCE_PLAN.md §17.15): a row for each, its employee number and time
 * as they came, its terminal, what's wrong with it, and when it reached
 * Nizmo, on the company's clock. Every cell is text, so nothing in a record
 * is ever worked out as a formula, and no number loses its zeros.
 */

export const DAMAGED_FILE_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

const wallClockOf = (at: Date, timeZone: string) => new Date(at.getTime() + offsetMsIn(at, timeZone)).toISOString().slice(0, 16).replace("T", " ")

export async function damagedFile(input: { locale: Locale; timeZone: string; total: number; records: DamagedRecord[] }): Promise<Buffer> {
    const words = input.locale === "ar" ? ar : en
    const book = new Workbook()
    const sheet = book.addWorksheet(words.att_refused_title, { views: [{ rightToLeft: input.locale === "ar", state: "frozen", ySplit: 1 }] })
    sheet.columns = [
        { header: words.att_refused_file_number, width: 30 },
        { header: words.att_refused_file_time, width: 22 },
        { header: words.att_refused_file_terminal, width: 24 },
        { header: words.att_refused_file_serial, width: 26 },
        { header: words.att_refused_file_fault, width: 30 },
        { header: words.att_refused_file_arrived, width: 20 },
    ].map(column => ({ ...column, style: { numFmt: "@" } }))
    sheet.getRow(1).font = { bold: true }
    for (const r of input.records) {
        const sent: AsSent = r.sent ? JSON.parse(r.sent) : {}
        sheet.addRow([shownAsSent(sent.userNumber ?? ""), shownAsSent(sent.at ?? "").replace("T", " "), r.terminal ?? "", shownAsSent(sent.serialNumber ?? ""), words[faultOf(r.reason)], wallClockOf(r.arrived, input.timeZone)])
    }
    // Past what one file holds, it says so, under its last row.
    if (input.total > input.records.length) {
        sheet.addRow([])
        sheet.addRow([words.att_refused_file_latest.replace("{n}", String(input.records.length)).replace("{total}", String(input.total))])
    }
    return Buffer.from(await book.xlsx.writeBuffer())
}
