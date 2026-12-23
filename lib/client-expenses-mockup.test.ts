import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { clientExpenseStatusOf, CLIENT_EXPENSE_STATUSES } from "@/lib/client-expenses"
import { pageInRange } from "@/components/ui"

// Client expenses on the Costs page as the approved mockup draws them (canvas
// KwRyaaZ6ZfZ7yeWRRX5TAf, 12 Dec 2026), kept on the Costs page as the owner asked.
const tab = readFileSync("components/expenses/ClientExpensesTab.tsx", "utf8")
const service = readFileSync("lib/services/client-expense.service.ts", "utf8")

describe("client expenses as the approved mockup draws them", () => {
    it("shows the three totals above the list", () => {
        expect(tab).toContain("<TotalTiles items={[")
        for (const key of ["client_expense_pending", "client_expenses_total_posted", "client_expenses_total_issued_year"] as const) {
            expect(tab).toContain(`t('${key}')`)
            expect(en[key]).toBeTruthy()
            expect(ar[key]).toBeTruthy()
        }
        expect(en.client_expenses_total_posted).toBe("Posted, not on a statement yet")
        expect(en.client_expenses_total_issued_year).toBe("On issued statements this year")
        // Summed over all the viewer may see, whatever the filter.
        expect(service).toContain("where: { AND: [scope, extra] }")
    })

    it("filters by status, and only by the statuses the mockup names", () => {
        expect(CLIENT_EXPENSE_STATUSES).toEqual(["pending", "posted", "issued"])
        expect(clientExpenseStatusOf("posted")).toBe("posted")
        expect(clientExpenseStatusOf("collected")).toBeUndefined()
        expect(clientExpenseStatusOf(null)).toBeUndefined()
        expect(tab).toContain("params.set('status', status)")
        // A status never widens the viewer's scope: a viewer who sees posted ones only
        // asking for pending ones got them when the two were spread together.
        expect(service).toContain("AND: [scope, ...(input.status ? [statusWhere[input.status]] : [])")
    })

    it("filters like the other Costs tabs: the filter bar, a search box and the status", () => {
        expect(tab).toContain("<FilterBar")
        expect(tab).toContain("<SearchInput {...p} autoComplete=\"off\" placeholder={t('client_expenses_search')}")
        expect(tab).toContain("icon={CircleDashedIcon}")
        expect(tab).toContain("if (search) params.set('q', search)")
        expect(tab).not.toContain('<div className="ui-panel">')
        // Searched by the server, within what the viewer may see, never wider.
        expect(service).toContain("...(input.expenseId ? [{ id: input.expenseId }] : []), ...search]")
        expect(service).toContain("{ client: { name: contains } }, { client: { nameAr: contains } }")
        expect(readFileSync("app/api/client-expenses/route.ts", "utf8")).toContain('q: searchParams.get("q") ?? undefined')
        for (const key of ["client_expenses_search", "client_expenses_none_found"] as const) {
            expect(en[key]).toBeTruthy()
            expect(ar[key]).toBeTruthy()
        }
    })

    it("shows the last page there is once the one shown is gone, as when its only row is deleted (Codex on PR 588)", () => {
        expect(tab).toContain("useAdjustOnChange([pages], () => { if (pages !== undefined) setPage(p => pageInRange(p, pages)) })")
        expect([pageInRange(2, 1), pageInRange(1, 0), pageInRange(2, 3)]).toEqual([1, 1, 2])
    })

    it("names the approve button for what it does", () => {
        // "Approve" on the row, as the mockup of 22 Dec 2026 draws it; its dialog says what it approves.
        expect(tab).toContain("{t('client_fee_approve')}<span className=\"ui-visually-hidden\"> {row.purpose}</span></Button>")
        expect(tab).toContain("command === 'approve' ? t('client_expense_approve')")
        expect(tab).not.toContain("t('expenses_approve')")
        expect(en.client_expense_approve).toBe("Approve client charge")
    })

    it("shows the newest correction under what it was for, with its reason", () => {
        expect(tab).toContain("{row.lastCorrection && <div className=\"ui-item-detail\">")
        // On a phone too: the card leaves out the purpose column, so it says the
        // same lines under its title (Codex on 628e2d0).
        expect(tab).toContain("<ItemTitle title={<bdi>{row.purpose}</bdi>} />\n            {underPurpose(row)}")
        expect(tab).toContain("note={<>\n                                    <div>{underPurpose(row)}</div>")
        expect(en.client_expense_corrected_amount).toBe("Corrected: expense changed from {oldAmount} to {amount}.")
        // A correction that changed no money only added the receipt (Codex on 6de8f97).
        expect(tab).toContain(": amount ? 'client_expense_corrected_amount' : 'client_expense_corrected_receipt'")
        expect(en.client_expense_corrected_receipt).toBe("Corrected: receipt added.")
        for (const key of ["client_expense_corrected_amount", "client_expense_corrected_fee", "client_expense_corrected_both", "client_expense_corrected_receipt"] as const) {
            expect(ar[key]).toContain("صُحّح")
        }
    })

    it("links an issued expense to its statement, by its number", () => {
        expect(tab).toContain("t('client_expense_on_statement')")
        expect(en.client_expense_on_statement).toBe("Statement {n}")
        expect(ar.client_expense_on_statement).toBe("كشف {n}")
    })

    it("joins nothing with a middle dot", () => {
        expect(tab).not.toContain("·")
    })
})
