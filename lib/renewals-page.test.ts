import { describe, expect, it, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { Renewal } from "./renewals"

/**
 * The renewals register's page (LATER_CHANGES_PLAN.md §7.86; DESIGN.md §5.5):
 * what repeats, when next, and its two actions, for whoever may take them.
 */

const address = { query: "" }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(address.query),
    usePathname: () => "/dashboard/obligations/renewals",
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key === "renewals_once_then" ? "once, then {date}" : key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: () => "Obligations" }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => true, scope: () => "COMPANY" }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))

const renewal = (fields: Partial<Renewal> = {}): Renewal => ({
    id: "o1", title: "VAT return", client: { name: "Nile Foods", nameAr: null }, recurrence: "MONTHLY", current: "2027-01-20", next: "2027-02-20", usual: "2027-02-20",
    once: false, keeps: 20, from: "2027-01-21", then: null, mayChange: true, zone: "Africa/Cairo",
    series: { deadline: new Date("2027-01-20T10:00:00Z"), recurrence: "MONTHLY" }, ...fields,
})
async function page(rows: Renewal[], query = "") {
    address.query = query
    const { default: RenewalsClient } = await import("@/app/(dashboard)/dashboard/obligations/renewals/RenewalsClient")
    return renderToStaticMarkup(h(RenewalsClient, {
        rows: rows.map(r => ({ ...r, people: [{ id: "u2", firstName: "Mona", lastName: "Adel" }] })) as never, selectable: rows.filter(r => r.mayChange),
        total: rows.length, page: 1, totalPages: 1, today: "2027-01-02",
    }))
}

describe("the renewals register", () => {
    it("lists each as a table row and a phone card, with its deadline now and its next renewal", async () => {
        const html = await page([renewal()])
        for (const part of ['<table class="ui-table">', 'class="ui-list-card"', 'href="/dashboard/obligations/o1"', "Nile Foods", "recurrence_monthly", "Mona Adel", "20 Jan", "20 Feb"]) expect(html).toContain(part)
        expect(html).not.toContain("once, then")
        expect(await page([renewal({ next: "2027-02-25", once: true, then: "2027-03-20" })])).toMatch(/once, then .*20 Mar/)
    })

    it("gives each its two actions and a checkbox, and every result one of its own", async () => {
        const html = await page([renewal()])
        expect(html).toContain('aria-label="renewals_change_for"')
        expect(html).toContain('aria-label="renewals_stop_for"')
        // In the table's header and above the cards, and one a row in each.
        expect(html.match(/aria-label="renewals_select_all"/g)).toHaveLength(2)
        expect(html.match(/aria-label="ui_select_row"/g)).toHaveLength(2)
    })

    it("only lists them for whoever adds obligations and doesn't edit them", async () => {
        const html = await page([renewal({ mayChange: false })])
        expect(html).toContain("VAT return")
        for (const part of ["checkbox", "renewals_change", "renewals_stop"]) expect(html).not.toContain(part)
    })

    it("says when there are none, and when the filters leave none", async () => {
        const none = await page([])
        expect(none).toContain("renewals_empty_detail")
        expect(none).not.toContain("obligations_search")
        const narrowed = await page([], "search=zakat")
        expect(narrowed).toContain("renewals_empty_filters")
        expect(narrowed).toContain("obligations_search")
    })
})
