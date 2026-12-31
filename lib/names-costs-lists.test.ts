import { beforeEach, describe, it, expect, vi } from "vitest"
import { createElement as h, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"

/**
 * The Costs page's other lists in the page's language (LATER_CHANGES_PLAN.md
 * §3.1, 8m): Charged to clients names each client, and Custody each holder,
 * their history's heading, the client a part is held for, and the dialog
 * that records on it. Each in Arabic on an Arabic page where it has an Arabic
 * name, and in English where it doesn't yet. Made-up people and clients.
 */

const state = {
    locale: "ar" as "en" | "ar",
    swr: {} as Record<string, unknown>,
}
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "a1", role: "ADMIN", companyId: "c1" } }, status: "authenticated" }) }))
vi.mock("@/lib/useCan", () => ({
    useViewer: () => ({ id: "a1", role: "ADMIN", companyId: "c1" }),
    useCan: () => ({ can: () => true, companyWide: () => true, scope: () => "COMPANY", canFor: () => true }),
}))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => "/dashboard/costs",
}))
// Each request answered by the start of its address; a list's key is [address, company].
vi.mock("swr", () => ({
    default: (key: string | [string, string] | null) => {
        if (!key) return { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
        const url = Array.isArray(key) ? key[0] : key
        const found = Object.entries(state.swr).find(([start]) => url.startsWith(start))?.[1]
        const data = found === undefined ? undefined : Array.isArray(key) ? { scope: key[1], url, body: found } : found
        return { data, error: undefined, isLoading: found === undefined, isValidating: false, mutate: async () => {} }
    },
    useSWRConfig: () => ({ mutate: () => {} }),
}))
// Not what's checked here.
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/DatePickerSingle", () => ({ default: () => null }))
vi.mock("@/components/locations/useClientOptions", () => ({ useClientOptions: () => ({ clients: [], loading: false, failed: false }) }))
vi.mock("@/components/charges/ChargeFeeDialog", () => ({ default: () => null }))
// A dialog is drawn once the page is in the browser; here, as it would be.
vi.mock("@/components/ui", async original => ({
    ...(await original<typeof import("@/components/ui")>()),
    Dialog: ({ open, title, children, actions }: { open: boolean; title: ReactNode; children: ReactNode; actions?: ReactNode }) =>
        open ? h("div", { role: "dialog" }, h("h2", null, title), children, actions) : null,
}))

const NOOR = { id: "k1", name: "Al Noor Trading", nameAr: "النور للتجارة" }
const DELTA = { id: "k2", name: "Delta Foods", nameAr: null }
type Named = { id: string; name: string; nameAr: string | null }
const ALI: Named = { id: "u1", name: "Ali Hassan", nameAr: "علي حسن" }
const MONA: Named = { id: "u2", name: "Mona Adel", nameAr: null }

const unescape = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
const render = (node: ReactNode) => unescape(renderToStaticMarkup(h("div", null, node)))

beforeEach(() => { state.locale = "ar"; state.swr = {} })

describe("Charged to clients, in the page's language", () => {
    const charge = (id: string, client: object | null, more: object = {}) => ({
        id, amount: 100, serviceFee: 0, description: null, authorName: "Hana Saad", receiptUrl: null, notCharged: false, collectedAt: null,
        createdAt: "2026-11-20T09:00:00Z", task: { id: `t-${id}`, title: "Fix the gate", client }, ...more,
    })
    async function charges() {
        state.swr["/api/charges"] = { data: { data: [charge("c1", NOOR, { authorNameAr: "هناء سعد" }), charge("c2", DELTA, { authorName: "Omar Adel" })], total: 2, totalPages: 1, totals: { paidOut: 200, serviceFees: 0, totalDue: 200 }, summary: null, collect: null } }
        const { default: ChargesList } = await import("@/components/charges/ChargesList")
        return render(h(ChargesList))
    }

    it("names each row's client in Arabic, and one with no Arabic name in English", async () => {
        const html = await charges()
        expect(html).toContain("النور للتجارة")
        expect(html).not.toContain("Al Noor Trading")
        expect(html).toContain("Delta Foods")
    })

    it("keeps the English on an English page", async () => {
        state.locale = "en"
        const html = await charges()
        expect(html).toContain("Al Noor Trading")
        expect(html).not.toContain("النور للتجارة")
    })

    it("names whoever paid each in the page's language too, or by the name kept with it (step 8s)", async () => {
        const html = await charges()
        expect(html).toContain("هناء سعد")
        expect(html).not.toContain("Hana Saad")
        expect(html).toContain("Omar Adel")
        state.locale = "en"
        expect(await charges()).toContain("Hana Saad")
    })
})

describe("Custody, in the page's language", () => {
    const holder = (person: Named) => ({ ...person, atWork: true, balance: 500, earmarked: 0, awaiting: 0, lastDate: null })
    async function holders() {
        state.swr["/api/cash-advances?"] = { data: { data: [holder(ALI), holder(MONA)], total: 2, totalPages: 1, totals: { held: 1000, awaiting: 0, holders: 2 }, today: "2026-11-29" } }
        const { default: CashAdvancesList } = await import("@/components/cash-advances/CashAdvancesList")
        return render(h(CashAdvancesList))
    }

    it("names each holder in Arabic, and one with no Arabic name in English, the row's menu too", async () => {
        const html = await holders()
        expect(html).toContain("<bdi>علي حسن</bdi>")
        expect(html).not.toContain("Ali Hassan")
        expect(html).toContain("<bdi>Mona Adel</bdi>")
        expect(html).toContain("ui_more_actions_for".replace("{name}", "علي حسن"))
    })

    it("keeps the English on an English page", async () => {
        state.locale = "en"
        const html = await holders()
        expect(html).toContain("<bdi>Ali Hassan</bdi>")
        expect(html).not.toContain("علي حسن")
    })

    const entry = { id: "e1", kind: "GIVEN", amount: 200, date: "2026-11-20", note: null, photoUrl: null, confirmedAt: "2026-11-20T10:00:00Z", recordedByName: "Hana Saad", createdAt: "2026-11-20T09:00:00Z", task: null, forTask: null, forClient: NOOR, partGone: false, counterpartName: null }
    async function history(locale: "en" | "ar" = "ar") {
        state.locale = locale
        state.swr["/api/cash-advances/u1"] = { data: { today: "2026-11-29", person: { ...ALI, atWork: true }, balance: 500, running: 300, held: [{ forTask: null, forClient: NOOR, amount: 200 }], awaiting: 0, data: [entry], total: 1, totalPages: 1, canGive: true } }
        const { default: CashAdvanceHistory } = await import("@/components/cash-advances/CashAdvanceHistory")
        return render(h(CashAdvanceHistory, { userId: "u1" }))
    }

    it("heads someone's history with their Arabic name, and names the client a part is for in Arabic", async () => {
        const html = await history()
        expect(html).toContain('<h1 class="ui-page-title"><bdi>علي حسن</bdi></h1>')
        expect(html).toContain("<bdi>النور للتجارة</bdi>")
        expect(html).not.toContain("Al Noor Trading")
        expect(html).not.toContain("Ali Hassan")
    })

    it("keeps the English in the history on an English page", async () => {
        const html = await history("en")
        expect(html).toContain('<h1 class="ui-page-title"><bdi>Ali Hassan</bdi></h1>')
        expect(html).toContain("<bdi>Al Noor Trading</bdi>")
    })

    it("names a part's client in Arabic in the dialog that records on it", async () => {
        state.swr["/api/cash-advances/u1?limit=1"] = { data: { balance: 500, owed: null, running: 300, held: [{ forTask: null, forClient: NOOR, amount: 200 }, { forTask: null, forClient: DELTA, amount: 100 }] } }
        const { default: CashAdvanceDialog } = await import("@/components/cash-advances/CashAdvanceDialog")
        const html = render(h(CashAdvanceDialog, { person: { id: "u1", name: "علي حسن", balance: 500 }, kind: "RETURNED", today: "2026-11-29", onClose: () => {}, onSaved: () => {} }))
        expect(html).toContain("⁨النور للتجارة⁩")
        expect(html).toContain("⁨Delta Foods⁩")
        expect(html).not.toContain("Al Noor Trading")
    })
})

describe("Give custody to someone the company owes", () => {
    it("says what's owed under the amount, with no minus (§7.51)", async () => {
        state.locale = "en"
        state.swr["/api/cash-advances/u1/purposes"] = { data: { on: false, holds: true, tasks: [], clients: [], funding: { accounts: [], personal: 3000 } } }
        state.swr["/api/cash-advances/u1?limit=1"] = { data: { balance: -1200, owed: null, running: -1200, held: [] } }
        const { default: CashAdvanceDialog } = await import("@/components/cash-advances/CashAdvanceDialog")
        const html = render(h(CashAdvanceDialog, { person: { id: "u1", name: "Mona Adel", balance: -1200 }, kind: "GIVEN", today: "2026-12-31", onClose: () => {}, onSaved: () => {} }))
        expect(html).toContain("advances_company_owes")
        expect(html).toContain("1,200.00")
        expect(html).not.toContain("-1,200.00")
        expect(html.indexOf('name="amount"')).toBeGreaterThan(-1)
        expect(html.indexOf('name="amount"')).toBeLessThan(html.indexOf("advances_company_owes"))
    })
})

describe("the clients money may be given for", () => {
    it("are each in the page's language, an Arabic page's in Arabic order", async () => {
        const { clientChoices } = await import("@/lib/cash-advances")
        const sami = { id: "k3", name: "Sami Motors", nameAr: "أحمد للسيارات" }
        expect(clientChoices([NOOR, DELTA, sami], "ar")).toEqual([
            { value: "k3", label: "أحمد للسيارات" },
            { value: "k1", label: "النور للتجارة" },
            { value: "k2", label: "Delta Foods" },
        ])
        expect(clientChoices([NOOR, DELTA, sami], "en")).toEqual([
            { value: "k1", label: "Al Noor Trading" },
            { value: "k2", label: "Delta Foods" },
            { value: "k3", label: "Sami Motors" },
        ])
    })
})
