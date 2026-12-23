import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { PAY_BACK_CLOSED, custodyPartOf, payBackReady, payBackStep, payOfferOf, type ExpenseRow, type PayBackEvent } from "./expenses"

/**
 * Paying an expense back (LATER_CHANGES_PLAN.md §7.25, 25b-1; DESIGN.md §5.5,
 * Expenses, Pay back): what custody may pay of it, as the screen and the
 * server both check it; how a paid one says how and when; and Pay back on the
 * Expenses tab for one approved, for whoever may pay it, View otherwise.
 */

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useCan", () => ({ useViewer: () => ({ id: "a1", name: "Amal One", role: "ADMIN" }), useCan: () => ({ can: () => true }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (k: string) => k }) }))
vi.mock("@/components/charges/CostsTabs", () => ({ default: () => null }))
vi.mock("@/components/expenses/ExpenseDialog", () => ({ default: () => null }))
vi.mock("@/components/expenses/ReviewDialog", () => ({ default: () => null }))
vi.mock("@/components/expenses/PayBackDialog", () => ({ default: () => null }))
vi.mock("@/components/lists/useNameFilter", () => ({ useNameFilter: () => [] }))
const state = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock("@/components/expenses/shared", async importOriginal => ({
    ...(await importOriginal<typeof import("@/components/expenses/shared")>()),
    useExpenses: () => ({
        url: "/api/expenses", failed: false, isLoading: false, isValidating: false, reload: () => {},
        data: {
            rows: state.rows, total: state.rows.length, pages: 1, page: 1, persons: [], waiting: 0,
            totals: { waiting: { amount: "0.00", count: 0 }, approved: { amount: "0.00", count: 0 }, paidThisMonth: { amount: "0.00", count: 0 } },
            taskCosts: { rows: [], total: 0, pages: 1, page: 1 }, rule: { receiptsAsked: false, receiptFrom: 0 }, today: "2026-11-30", people: [],
        },
    }),
}))

const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
    id: "x", userId: "e1", personName: "Ehab One", addedById: "e1", addedByName: "Ehab One", amount: "180.00", spentOn: "2026-11-26",
    purpose: "Taxi", nameEntryId: null, details: null, receiptUrl: null, status: "APPROVED", createdAt: "2026-11-26T10:00:00.000Z", updatedAt: "2026-11-27T10:00:00.000Z",
    decidedAt: "2026-11-27T10:00:00.000Z", decidedByName: "Amal One", rejectionReason: null, mayChange: false, mayDelete: false, mayDecide: false,
    mayPay: false, payWay: null, fromCustody: null, paidAt: null, paidOn: null, paidByName: null, payslip: null, ...over,
})

describe("what custody pays of an expense", () => {
    it("is more than nothing, no more than the expense nor what's held, to the piastre", () => {
        expect(custodyPartOf("100", 180, 150)).toBe(100)
        expect(custodyPartOf("180.00", 180)).toBe(180)
        expect(custodyPartOf("150", 180, 150)).toBe(150)
        expect(custodyPartOf(" 12.5 ", 180)).toBe(12.5)
        expect(custodyPartOf("١٠٠٫٥٠".replace("٫", "."), 180)).toBe(100.5)
        expect(custodyPartOf("150.01", 180, 150)).toBeNull()
        expect(custodyPartOf("180.01", 180)).toBeNull()
        expect(custodyPartOf("0", 180)).toBeNull()
        expect(custodyPartOf("12.505", 180)).toBeNull()
        expect(custodyPartOf("-5", 180)).toBeNull()
        expect(custodyPartOf("abc", 180)).toBeNull()
        expect(custodyPartOf(undefined, 180)).toBeNull()
    })
})

describe("what Pay back offers", () => {
    it("is read from the server's answer, and a failed load is never taken as holding none (Codex on PR 462)", () => {
        expect(payOfferOf({ data: { custody: true, held: 100 } })).toEqual({ custody: true, held: 100, payslip: null })
        expect(payOfferOf({ data: { custody: false, held: 0 } })).toEqual({ custody: false, held: 0, payslip: null })
        expect(payOfferOf(null)).toBeNull()
        expect(payOfferOf({ error: "Server error" })).toBeNull()
        expect(payOfferOf({ data: { custody: "yes", held: 100 } })).toBeNull()
        expect(payOfferOf({ data: { custody: true } })).toBeNull()
    })
})

describe("Pay back, each time it's opened (Codex on PR 462)", () => {
    const run = (...events: PayBackEvent[]) => events.reduce(payBackStep, PAY_BACK_CLOSED)
    const custody = { custody: true, held: 100, payslip: null }
    const none = { custody: false, held: 0, payslip: null }

    it("can't pay until what they hold has loaded, and starts at custody where there's some", () => {
        expect(payBackReady(run({ type: "open", id: "e1" }), 180)).toBe(false)
        const loaded = run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: custody, amount: 180 })
        expect(loaded).toMatchObject({ way: "CUSTODY", typed: "100.00" })
        expect(payBackReady(loaded, 180)).toBe(true)
    })

    it("forgets the last offer when closed, so the same one opened again loads afresh", () => {
        const again = run(
            { type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: none, amount: 180 },
            { type: "close" }, { type: "open", id: "e1" },
        )
        expect(again.offer).toBeNull()
        expect(payBackReady(again, 180)).toBe(false)
        expect(run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: custody, amount: 180 }, { type: "close" })).toEqual(PAY_BACK_CLOSED)
        const failed = payBackStep(again, { type: "failed", id: "e1" })
        expect(failed.failed).toBe(true)
        expect(payBackReady(failed, 180)).toBe(false)
    })

    it("a failed load, or Try again, leaves nothing to pay with", () => {
        const open = run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: none, amount: 180 })
        const failed = payBackStep(open, { type: "failed", id: "e1" })
        expect(failed.offer).toBeNull()
        expect(payBackReady(failed, 180)).toBe(false)
        // Even holding an offer, a failed load leaves nothing to pay with.
        expect(payBackReady({ ...open, failed: true }, 180)).toBe(false)
        const retried = payBackStep(open, { type: "retry" })
        expect(retried.offer).toBeNull()
        expect(retried.tries).toBe(1)
        expect(payBackReady(retried, 180)).toBe(false)
    })

    it("drops a load for one no longer open", () => {
        const other = run({ type: "open", id: "e1" }, { type: "close" }, { type: "open", id: "e2" }, { type: "loaded", id: "e1", offer: custody, amount: 180 })
        expect(other.offer).toBeNull()
        expect(payBackReady(other, 180)).toBe(false)
    })

    it("in cash needs no amount; from custody needs one that can be used", () => {
        const loaded = run({ type: "open", id: "e1" }, { type: "loaded", id: "e1", offer: custody, amount: 180 })
        expect(payBackReady(payBackStep(loaded, { type: "typed", typed: "120" }), 180)).toBe(true)
        expect(payBackReady(payBackStep(loaded, { type: "typed", typed: "181" }), 180)).toBe(false)
        expect(payBackReady(payBackStep(loaded, { type: "way", way: "CASH" }), 180)).toBe(true)
    })
})

describe("a paid one, on the lists", () => {
    it("says how and when it was paid back, in both languages", async () => {
        const { paidHow } = await import("@/components/expenses/shared")
        const { moneyIn } = await import("@/components/expenses/shared")
        const t = (key: string) => en[key as keyof typeof en] ?? key
        const money = moneyIn("en", "EGP")
        const paid = { amount: "180.00", paidOn: "2026-11-30", status: "PAID" as const, payslip: null }
        expect(paidHow(t as never, { ...paid, payWay: "CASH", fromCustody: null }, money, "en")).toBe("Paid back in cash, 30 Nov 2026")
        expect(paidHow(t as never, { ...paid, payWay: "CUSTODY", fromCustody: "180.00" }, money, "en")).toBe("Paid back from custody, 30 Nov 2026")
        expect(paidHow(t as never, { ...paid, payWay: "CUSTODY", fromCustody: "100.00" }, money, "en")).toBe("Paid back: 100.00 EGP from custody, 80.00 EGP in cash, 30 Nov 2026")
        for (const key of ["expenses_paid_CASH", "expenses_paid_CUSTODY", "expenses_paid_split", "expenses_pay_title", "expenses_pay_holds", "notice_expense_paid"] as const) {
            expect(ar[key], key).toBeTruthy()
            expect(ar[key].match(/\{\w+\}/g) ?? [], key).toEqual(en[key].match(/\{\w+\}/g) ?? [])
        }
    })
})

describe("the Expenses tab's buttons", () => {
    it("is Pay back for one approved that the viewer may pay, View otherwise; a paid one says how", async () => {
        const ExpensesTab = (await import("@/components/expenses/ExpensesTab")).default
        state.rows = [
            row({ id: "a", mayPay: true }),
            row({ id: "b", mayPay: false }),
            row({ id: "c", status: "PAID", payWay: "CASH", paidAt: "2026-11-29T22:30:00.000Z", paidOn: "2026-11-30", paidByName: "Amal One" }),
        ]
        const html = renderToStaticMarkup(h(ExpensesTab, { tabs: [], waiting: 0, adds: false }))
        // Each row is drawn twice, as the table's row and the phone's card.
        expect(html.split(">Pay back</").length - 1).toBe(2)
        expect(html.split(">View</").length - 1).toBe(4)
        expect(html).toContain("Paid back in cash, 30 Nov 2026")
    })
})
