import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest"
import { createElement as h, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import type { ExpenseRow } from "./expenses"

/**
 * Change and Delete for one's own waiting expense (LATER_CHANGES_PLAN.md
 * §7.25, §7.66; DESIGN.md §5.5, Expenses): on My costs, and, by the owner's choice on
 * PR 460, on the Expenses tab too, beside Review, so whoever approves expenses
 * can put right their own before it's decided. On someone else's, Delete
 * alone, for whoever may delete others' before approval; neither on one
 * decided. The server says which (mayChange, mayDelete); the screens follow it.
 */

const NONE = { amount: "0.00", count: 0 }
const state = { rows: [] as ExpenseRow[], role: "ADMIN", total: 0, pages: 1, waiting: undefined as number | undefined, totals: { waiting: NONE, approved: NONE, paidThisMonth: NONE } }

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useCan", () => ({ useViewer: () => ({ id: "a1", name: "Amal One", role: state.role }), useCan: () => ({ can: () => true }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: state.role } } }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: state.role === "SUPER_ADMIN" ? "c1" : null }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => k }) }))
// The tabs say how many wait: here, the count they were given.
vi.mock("@/components/charges/CostsTabs", () => ({ default: (p: { waiting?: number }) => h("span", { "data-waiting": String(p.waiting ?? 0) }) }))
vi.mock("@/components/expenses/ExpenseDialog", () => ({ default: () => null }))
// The company's saved cost names, as the filter offers them.
vi.mock("@/components/lists/useNameFilter", () => ({
    useNameFilter: (_kind: string, key: string, value: string) => [{ key, label: "Cost name", value, options: [{ value: "", label: "All cost names" }, { value: "ln-taxi", label: "Taxi" }] }],
}))
vi.mock("@/components/expenses/ReviewDialog", () => ({ default: () => null }))
vi.mock("@/components/expenses/shared", async importOriginal => ({
    ...(await importOriginal<typeof import("@/components/expenses/shared")>()),
    useExpenses: () => ({
        url: "/api/expenses", failed: false, isLoading: false, isValidating: false, reload: () => {},
        data: {
            rows: state.rows, total: state.total || state.rows.length, pages: state.pages, page: 1, persons: [], totals: state.totals, waiting: state.waiting,
            taskCosts: { rows: [], total: 0, pages: 1, page: 1 }, rule: { receiptsAsked: false, receiptFrom: 0 }, today: "2026-11-29", people: [],
        },
    }),
}))

const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
    id: "x", userId: "a1", personName: "Amal One", addedById: "a1", addedByName: "Amal One", amount: "210.00", spentOn: "2026-11-28",
    purpose: "Printer paper", nameEntryId: null, details: null, receiptUrl: null, status: "WAITING", createdAt: "2026-11-28T10:00:00.000Z", updatedAt: "2026-11-28T10:00:00.000Z",
    decidedAt: null, decidedByName: null, rejectionReason: null, mayChange: false, mayDelete: false, mayDecide: false, mayPay: false, payWay: null, fromCustody: null, paidAt: null, paidOn: null, paidByName: null, payslip: null, ...over,
})
// Each row is drawn twice, as the table's row and the phone's card, one shown.
const count = (html: string, word: string) => html.split(`>${word}</`).length - 1

let ExpensesTab: (p: { tabs: never[]; waiting: number; adds: boolean; reports?: boolean }) => ReactElement
let MyCosts: () => ReactElement
beforeAll(async () => {
    ExpensesTab = (await import("@/components/expenses/ExpensesTab")).default as never
    MyCosts = (await import("@/components/expenses/MyCosts")).default as never
})
beforeEach(() => { state.rows = []; state.role = "ADMIN"; state.waiting = undefined; state.total = 0; state.pages = 1; state.totals = { waiting: NONE, approved: NONE, paidThisMonth: NONE } })

describe("the Expenses tab", () => {
    it("offers Change and Delete beside Review on one's own waiting expense", () => {
        state.rows = [row({ id: "own", mayChange: true, mayDelete: true, mayDecide: true })]
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 1, adds: true }))
        expect(count(html, en.expenses_change)).toBe(2)
        expect(count(html, en.delete)).toBe(2)
        expect(count(html, en.expenses_review)).toBe(2)
    })

    it("offers Delete, without Change, on someone else's for whoever may delete it before approval", () => {
        state.rows = [row({ id: "theirs", userId: "e1", personName: "Ehab One", addedById: "e1", addedByName: "Ehab One", mayDelete: true })]
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 1, adds: false }))
        expect(count(html, en.expenses_change)).toBe(0)
        expect(count(html, en.delete)).toBe(2)
        expect(count(html, en.expenses_view)).toBe(2)
    })

    it("links the expense statement only for whoever reads it", () => {
        const draw = (reports: boolean) => renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 0, adds: false, reports }))
        expect(draw(true)).toContain("/dashboard/costs/expenses/statement")
        expect(draw(false)).not.toContain("/dashboard/costs/expenses/statement")
    })

    it("offers only Review on someone else's, and only View on one decided", () => {
        state.rows = [
            row({ id: "theirs", userId: "e1", personName: "Ehab One", addedById: "e1", addedByName: "Ehab One", mayDecide: true }),
            row({ id: "decided", status: "APPROVED" }),
        ]
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 1, adds: true }))
        expect(count(html, en.expenses_change)).toBe(0)
        expect(count(html, en.delete)).toBe(0)
        expect(count(html, en.expenses_review)).toBe(2)
        expect(count(html, en.expenses_view)).toBe(2)
    })
})

describe("the Super Admin, with a company picked", () => {
    it("has Add cost on the Expenses tab, as whoever pays expenses has (Codex on PR 460)", () => {
        state.role = "SUPER_ADMIN"
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 0, adds: true }))
        expect(count(html, en.expenses_add)).toBe(1)
    })
})

describe("My costs", () => {
    it("offers Change and Delete on one's own waiting expense, and neither on one added for them or decided", () => {
        state.rows = [
            row({ id: "own", mayChange: true, mayDelete: true }),
            row({ id: "for-them", addedById: "t1", addedByName: "Tarek One" }),
            row({ id: "decided", status: "REJECTED", rejectionReason: "Not a company cost" }),
        ]
        const html = renderToStaticMarkup(h(MyCosts))
        expect(count(html, en.expenses_change)).toBe(2)
        expect(count(html, en.delete)).toBe(2)
    })
})

describe("the totals and the pages, as the server counts them (Codex on PR 460)", () => {
    const pages = (html: string) => html.includes(en.ui_page_of.replace("{page}", "1").replace("{pages}", "3"))

    it("on the Expenses tab: the server's totals, not this page's, and its pages", () => {
        state.rows = [row({ id: "one", amount: "10.00" })]
        state.total = 120
        state.pages = 3
        state.totals = { waiting: { amount: "1270.00", count: 61 }, approved: { amount: "45.50", count: 2 }, paidThisMonth: { amount: "300.00", count: 3 } }
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 61, adds: true }))
        expect(html).toContain("1,270.00")
        expect(html).toContain("45.50")
        expect(html).toContain("300.00")
        expect(pages(html)).toBe(true)
    })

    it("on My costs: what's owed is what waits and what's approved, of all of them", () => {
        state.rows = [row({ id: "one", amount: "10.00" })]
        state.total = 120
        state.pages = 3
        state.totals = { waiting: { amount: "1000.00", count: 50 }, approved: { amount: "270.00", count: 9 }, paidThisMonth: { amount: "80.00", count: 1 } }
        const html = renderToStaticMarkup(h(MyCosts))
        expect(html).toContain("1,270.00")
        expect(html).toContain("80.00")
        expect(pages(html)).toBe(true)
    })
})

describe("the tab's count of those waiting (Codex on PR 460)", () => {
    it("is the list's, drawn again after each change, not the one the page came with", () => {
        state.waiting = 0
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: ["employee", "expenses"] as never, waiting: 3, adds: true }))
        expect(html).toContain('data-waiting="0"')
    })

    it("is the page's until the list comes", () => {
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: ["employee", "expenses"] as never, waiting: 3, adds: true }))
        expect(html).toContain('data-waiting="3"')
    })
})

describe("an expense's cost name and details (the owner's choice on PR 460)", () => {
    it("shows the name, and the details under it, on the Expenses tab and My costs", () => {
        state.rows = [row({ id: "named", purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the tax office and back" })]
        for (const html of [renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 1, adds: true })), renderToStaticMarkup(h(MyCosts))]) {
            expect(html).toContain("<bdi>Taxi</bdi>")
            expect(html).toContain("<bdi>to the tax office and back</bdi>")
        }
    })
})

describe("the cost name filter (the owner's choice on PR 460)", () => {
    it("is on the Expenses tab, offering the company's saved cost names", () => {
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 1, adds: true }))
        expect(html).toContain(">Cost name<")
        // A search select (the owner's list of Dec 18): its options are a list's rows.
        expect(html).toMatch(/role="option" aria-selected="false" class="ui-suggestion ui-searchselect-option"><bdi>Taxi<\/bdi><\/li>/)
    })

    it("is asked of the server, with the rest of the list's filters", async () => {
        const { expensesParams } = await import("@/components/expenses/shared")
        const asked = new URLSearchParams(expensesParams("en", false, "c1", { page: 2, status: "WAITING", person: "e1", costName: "ln-taxi", q: "bank" }))
        expect(Object.fromEntries(asked)).toEqual({ locale: "en", companyId: "c1", page: "2", status: "WAITING", person: "e1", costName: "ln-taxi", q: "bank" })
        expect(new URLSearchParams(expensesParams("ar", true, null, { status: "all" })).toString()).toBe("locale=ar&mine=1")
        // The team's alone, from a number on Home that counted those (§7.74).
        expect(expensesParams("en", false, "c1", { team: true })).toBe("locale=en&companyId=c1&team=1")
        expect(expensesParams("en", false, "c1", { team: false })).toBe("locale=en&companyId=c1")
    })
})
