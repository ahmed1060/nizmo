import { costNameKey, type StatementPeriod } from "@/lib/client-statement"
import type { ExpenseStatus } from "@/lib/expenses"

export const EXPENSE_STATEMENT_LIMIT = 500

export type ExpenseStatementRow = {
    id: string
    day: string
    person: string
    name: string
    details: string | null
    status: ExpenseStatus
    amountMinor: number
}

export type ExpenseStatementGroup = {
    key: string
    name: string
    rows: ExpenseStatementRow[]
    totalMinor: number
}

/** How many of a cost name's expenses its total counts: every one but those rejected. */
export const countedCharges = (group: ExpenseStatementGroup) => group.rows.filter(row => row.status !== "REJECTED").length

/** The cost names the totals list: those with something counted, so one whose expenses were all rejected is only in its own list below. */
export const summaryGroups = (groups: readonly ExpenseStatementGroup[]) => groups.filter(group => countedCharges(group) > 0)

export type ExpenseStatement = {
    company: { name: string; nameAr: string | null; logoUrl: string | null }
    scope: "team" | "company"
    period: StatementPeriod
    issuedOn: string
    groups: ExpenseStatementGroup[]
    count: number
    totalMinor: number
}

/** Group named claims in posting order, with one subtotal per matched name, rejected ones left out of it. */
export function expenseStatementGroups(rows: readonly (ExpenseStatementRow & { savedName?: string | null })[]): ExpenseStatementGroup[] {
    const groups = new Map<string, ExpenseStatementGroup>()
    for (const { savedName, ...row } of rows) {
        const name = savedName || row.name
        const key = costNameKey(name)
        const group = groups.get(key) ?? { key, name, rows: [], totalMinor: 0 }
        if (savedName) group.name = savedName
        group.rows.push(row)
        // A rejected one is listed, but was never owed: no total counts it (the owner, 10 December).
        if (row.status !== "REJECTED") group.totalMinor += row.amountMinor
        groups.set(key, group)
    }
    return [...groups.values()].sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name))
}
