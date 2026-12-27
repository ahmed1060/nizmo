import { taxNumberKey, taxNumberTyped } from "../../lib/tax-number"
import type { Login } from "./vault"
import { firstSheet } from "./xlsx"

/**
 * The office's Excel file of clients' logins (TAX_SERVER_PLAN.md §2): tax
 * number, username, password, in that order. Spaces at the ends of any of them
 * are left out, a password's too (the owner's choice): they come with a copy
 * and paste. A row that isn't whole is named by its number in the file, and the
 * others are added.
 */
export function readClients(file: Buffer): { logins: Login[]; skipped: { line: number; why: string }[] } {
    const logins: Login[] = []
    const skipped: { line: number; why: string }[] = []
    const lines = new Map<string, number>()
    firstSheet(file).forEach(({ line, cells }, at) => {
        const [taxNumber = "", username = "", password = ""] = cells.map(cell => cell.trim())
        if (!taxNumber && !username && !password) return
        const key = taxNumberKey(taxNumber)
        // The headings: words where the first row's number would be.
        if (at === 0 && taxNumber && !/\p{Nd}/u.test(taxNumber)) return
        const missing = [!taxNumber && "tax number", !username && "username", !password && "password"].filter(Boolean)
        const why = missing.length ? `no ${missing.join(" or ")}` : !key ? "the tax number isn't one" : lines.has(key) ? `the same tax number as row ${lines.get(key)}` : null
        if (why || !key) { skipped.push({ line, why: why ?? "" }); return }
        lines.set(key, line)
        logins.push({ taxNumber: taxNumberTyped(taxNumber), username, password })
    })
    return { logins, skipped }
}
