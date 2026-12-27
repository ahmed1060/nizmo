import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ExcelJS from "exceljs"
import { beforeEach, describe, expect, it } from "vitest"
import { readClients } from "../src/clients"
import { Vault } from "../src/vault"
import { XlsxError } from "../src/xlsx"
import { standInProtector } from "./stand-ins"

/** The clients' logins: from the office's Excel file to the encrypted file (TAX_SERVER_BUILD_PLAN.md, Task 8). Made-up data. */

async function excel(rows: unknown[][], dress?: (sheet: ExcelJS.Worksheet) => void): Promise<Buffer> {
    const book = new ExcelJS.Workbook()
    const sheet = book.addWorksheet("Clients")
    rows.forEach(row => sheet.addRow(row))
    dress?.(sheet)
    return Buffer.from(await book.xlsx.writeBuffer())
}

describe("the Excel file", () => {
    it("is read as its cells show: numbers whole, zeros at the start kept, a password's signs and inner spaces as they are, and the spaces at its ends left out", async () => {
        const file = await excel([
            ["رقم التسجيل", "اسم المستخدم", "كلمة المرور"],
            ["001002003", "delta", "a&b<c>\"1'"],
            [100200417, "nour", 20302030],
            [5, "safa", " x y "],
            ["١٠٠٢٠٠٥٨٨", "wadi", "سر١"],
        ], sheet => { sheet.getCell("A4").numFmt = "000000000" })
        expect(readClients(file)).toEqual({ skipped: [], logins: [
            { taxNumber: "001002003", username: "delta", password: "a&b<c>\"1'" },
            { taxNumber: "100200417", username: "nour", password: "20302030" },
            { taxNumber: "000000005", username: "safa", password: "x y" },
            { taxNumber: "100200588", username: "wadi", password: "سر١" },
        ] })
    })

    it("names a row that isn't whole by its number, and adds the others", async () => {
        const file = await excel([["100200301", "delta", "p1"], ["100200302", "", "p2"], [], ["100200303", "safa", "  "], ["", "x", "p"], ["12a", "y", "p"], ["0100200301", "z", "p"], ["100200304", "wadi", "p4"]])
        const { logins, skipped } = readClients(file)
        expect(logins.map(login => login.taxNumber)).toEqual(["100200301", "100200304"])
        expect(skipped).toEqual([
            { line: 2, why: "no username" }, { line: 4, why: "no password" }, { line: 5, why: "no tax number" },
            { line: 6, why: "the tax number isn't one" }, { line: 7, why: "the same tax number as row 1" },
        ])
    })

    it("says when it isn't an Excel file", () => {
        expect(() => readClients(Buffer.from("tax,user,password"))).toThrow(XlsxError)
        expect(() => readClients(Buffer.alloc(0))).toThrow(XlsxError)
    })
})

describe("the saved logins", () => {
    let folder: string
    const vault = () => new Vault(folder, standInProtector)
    const delta = { taxNumber: "0100200301", username: "delta.tax", password: "Secret-1" }
    beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "tax-vault-")) })
    const file = () => readFileSync(join(folder, "clients.json"), "utf8")

    it("open again on this computer, and the file holds neither the username nor the password", () => {
        expect(vault().set([delta])).toEqual({ added: 1, changed: 0, same: 0 })
        expect(vault().get("100200301")).toMatchObject(delta)
        for (const secret of [delta.username, delta.password, Buffer.from(delta.password).toString("base64").slice(0, 8)]) expect(file()).not.toContain(secret)
    })

    it("don't open where the computer's protection is another's", () => {
        vault().set([delta])
        const elsewhere = new Vault(folder, { ...standInProtector, open: () => Buffer.alloc(32, 7) })
        expect(() => elsewhere.get("100200301")).toThrow(/doesn't open/)
    })

    it("can't be moved from one client to another", () => {
        vault().set([delta, { taxNumber: "2", username: "u", password: "p" }])
        const kept = JSON.parse(file())
        kept.clients["2"].sealed = kept.clients["100200301"].sealed
        writeFileSync(join(folder, "clients.json"), JSON.stringify(kept))
        expect(() => vault().get("2")).toThrow(/doesn't open/)
    })

    it("one refused stays so until it's changed, whatever is added again", () => {
        const v = vault()
        v.set([delta])
        v.note(delta, { refused: true })
        expect(v.set([delta])).toEqual({ added: 0, changed: 0, same: 1 })
        expect(v.get("100200301")).toMatchObject({ refused: true })
        expect(v.set([{ ...delta, password: "Secret-2" }])).toEqual({ added: 0, changed: 1, same: 0 })
        expect(v.get("100200301")).toMatchObject({ refused: false, password: "Secret-2" })
        // The old one's refusal, noted after it was changed, isn't the new one's.
        v.note(delta, { refused: true })
        expect(v.list()).toEqual([{ taxNumber: "0100200301", name: null, refused: false }])
    })

    it("keep the name the portal gives, and go when they're removed", () => {
        const v = vault()
        v.set([delta])
        v.note(delta, { name: "شركة الدلتا" })
        expect(v.list()).toEqual([{ taxNumber: "0100200301", name: "شركة الدلتا", refused: false }])
        expect(v.remove("100200301")).toBe(true)
        expect(v.remove("100200301")).toBe(false)
        expect(v.list()).toEqual([])
    })
})
