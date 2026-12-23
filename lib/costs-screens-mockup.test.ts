import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

// Client expenses and Cash accounts as the approved mockup draws them (canvas
// QZxLAmwuEBuvi8VcVpQSZ6, approved 22 Dec 2026).
const read = (path: string) => readFileSync(path, "utf8")
const expenses = read("components/expenses/ClientExpensesTab.tsx")
const list = read("app/(dashboard)/dashboard/cash-advances/accounts/page.tsx")
const account = read("components/cash-advances/CashAccountPage.tsx")
const shared = read("components/cash-advances/cash-accounts.tsx")

describe("Client expenses", () => {
    it("has five columns, the expense and the fee under the total", () => {
        const columns = expenses.slice(expenses.indexOf("const columns: Column<ClientExpenseRow>[]"), expenses.indexOf("return <Page>"))
        expect([...columns.matchAll(/\{ key: '(\w+)'/g)].map(m => m[1])).toEqual(["date", "purpose", "total", "state", "actions"])
        expect(columns).toContain("client_expense_part_expense")
        expect(columns).toContain("client_expense_part_fee")
    })

    it("keeps Approve on the row and puts every other action in its menu", () => {
        const menu = expenses.slice(expenses.indexOf("const menu ="), expenses.indexOf("const actions ="))
        expect([...menu.matchAll(/key: '(\w+)'/g)].map(m => m[1])).toEqual(["statement", "receipt", "edit", "correct", "collect", "history", "delete"])
        expect(expenses).toContain("items.length > 0 && <RowMenu")
    })
})

describe("Cash accounts", () => {
    it("lists each account's balance and newest movement, its name opening its own page", () => {
        expect([...list.matchAll(/\{ key: "(\w+)"/g)].map(m => m[1])).toEqual(["name", "balance", "last"])
        expect(list).toContain("href={`/dashboard/cash-advances/accounts/${encodeURIComponent(account.id)}`}")
        expect(list).not.toContain("cash_account_top_up")
    })

    it("shows one account's movements in a table, with the balance after each", () => {
        expect([...account.matchAll(/\{ key: "(\w+)"/g)].map(m => m[1])).toEqual(["date", "what", "amount", "after", "actions"])
        expect(account).toContain('<Button variant="primary" icon={PlusIcon} onClick={() => setEditing({ action: "topUp" })}>')
        expect(account.match(/variant="primary"/g)).toHaveLength(1)
        // Custody is reversed once.
        expect(account).toContain('m.kind !== "CUSTODY" ? null')
        expect(account).toContain(": m.reversal ? <StatusBadge")
    })

    it("asks Manage cash accounts before either page shows anything", () => {
        expect(shared).toContain('if (viewer && !can("cash_accounts.manage")) return <AccessDenied />')
        for (const page of [list, account]) expect(page).toContain("<CashAccountsFor")
    })
})

it("has its words in both languages, with the same names to fill in", () => {
    const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()
    for (const key of ["cash_account_last", "cash_account_movements", "cash_account_no_movements", "cash_account_movement", "cash_account_after", "cash_account_below_zero",
        "cash_account_given_to", "cash_account_by", "cash_account_titled_by", "cash_account_roles_line", "cash_account_roles_none",
        "client_expense_part_expense", "client_expense_part_fee", "client_expense_parts", "client_expense_fee_only",
        "client_expense_delete_question", "client_expense_delete_hint", "client_fee_delete_confirm", "expenses_delete_question", "expenses_delete_hint"] as const) {
        expect(names(ar[key]), key).toEqual(names(en[key]))
    }
})
