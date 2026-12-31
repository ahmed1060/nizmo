import { beforeEach, describe, it, expect, vi } from "vitest"
import { createElement as h, type FunctionComponent, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"
import { ar } from "./translations/ar"
import { CLIENT_PAGE_LIMIT } from "./client-list"

/**
 * A client's own page shows each of its lists 5 at a time (DESIGN.md §5.5, A
 * client's page; LATER_CHANGES_PLAN.md §7.66), while the same lists' own
 * pages keep 20: its locations, charges and records, which the server pages,
 * and its sections, the people who sign in and its issued statements, which
 * the page already has whole. Its tax position is
 * lib/tax-position-section.test.ts's. Made-up clients and people.
 */

const state = {
    locale: "en" as "en" | "ar",
    keys: [] as string[],
    swr: {} as Record<string, unknown>,
}
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "a1", role: "ADMIN", companyId: "c1" } }, status: "authenticated" }) }))
vi.mock("@/lib/useCan", () => ({
    useViewer: () => ({ id: "a1", role: "ADMIN", companyId: "c1" }),
    useCan: () => ({ can: () => true, companyWide: () => true, scope: () => "COMPANY", canFor: () => true }),
}))
vi.mock("@/lib/features/useFeatures", () => ({ useFeatures: () => ({ has: () => true }) }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => "/dashboard/clients/k1",
}))
// Each request answered by the start of its address; a list's key is [address, company or client].
vi.mock("swr", () => ({
    default: (key: string | [string, string] | null) => {
        if (!key) return { data: undefined, error: undefined, isLoading: false, isValidating: false, mutate: async () => {} }
        const url = Array.isArray(key) ? key[0] : key
        state.keys.push(url)
        const found = Object.entries(state.swr).find(([start]) => url.startsWith(start))?.[1]
        const data = found === undefined ? undefined : Array.isArray(key) ? { scope: key[1], url, body: found } : found
        return { data, error: undefined, isLoading: found === undefined, isValidating: false, mutate: async () => {} }
    },
    useSWRConfig: () => ({ mutate: () => {} }),
}))
// Not what's checked here.
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/useClientOptions", () => ({ useClientOptions: () => ({ clients: [], loading: false, failed: false }) }))
vi.mock("@/components/locations/LocationForm", () => ({ default: () => null }))
vi.mock("@/components/charges/ChargeFeeDialog", () => ({ default: () => null }))
vi.mock("@/components/records/RecordForm", () => ({ default: () => null }))
vi.mock("@/components/records/RecordDialog", () => ({ default: () => null }))
vi.mock("@/components/records/RenewalDocument", () => ({ default: () => null }))
vi.mock("@/components/client-accounts/AddClientPerson", () => ({ default: () => null }))
// A dialog waits to be mounted in a browser; none is open here.
vi.mock("@/components/ui", async original => ({
    ...(await original<typeof import("@/components/ui")>()),
    Dialog: () => null,
    ConfirmDialog: () => null,
}))

const { pageOf } = await import("@/components/ui")
const render = (node: ReactNode) => renderToStaticMarkup(h("div", null, node))
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
const times = (html: string, text: string) => html.split(text).length - 1
/** The address a list's rows were asked for at. */
const asked = (path: string) => new URL(state.keys.find(key => key.startsWith(`${path}?`))!, "https://nizmo.test").searchParams

beforeEach(() => {
    state.locale = "en"
    state.keys = []
    state.swr = {}
})

describe("one page of a list the screen has whole", () => {
    it("is its rows, five at a time, the last page with what's left", () => {
        expect(CLIENT_PAGE_LIMIT).toBe(5)
        expect(pageOf(upTo(7), 1, 5)).toEqual({ shown: [1, 2, 3, 4, 5], page: 1, pageCount: 2 })
        expect(pageOf(upTo(7), 2, 5)).toEqual({ shown: [6, 7], page: 2, pageCount: 2 })
        expect(pageOf(upTo(5), 1, 5)).toEqual({ shown: [1, 2, 3, 4, 5], page: 1, pageCount: 1 })
    })

    it("is the last there is once the page asked for has gone, and the first of none", () => {
        // The only one on the second page removed.
        expect(pageOf(upTo(5), 2, 5)).toEqual({ shown: [1, 2, 3, 4, 5], page: 1, pageCount: 1 })
        expect(pageOf([], 3, 5)).toEqual({ shown: [], page: 1, pageCount: 0 })
    })
})

describe("the lists the server pages", () => {
    it("ask for 5 locations on a client's page, and 20 on Locations", async () => {
        const { default: LocationsList } = await import("@/components/locations/LocationsList")
        render(h(LocationsList, { clientId: "k1" }))
        expect(asked("/api/locations").get("limit")).toBe("5")
        expect(asked("/api/locations").get("clientId")).toBe("k1")
        state.keys = []
        render(h(LocationsList, {}))
        expect(asked("/api/locations").get("limit")).toBe("20")
    })

    it("ask for 5 charges on a client's page, and 20 on Charged to clients", async () => {
        // Its props have a default, which createElement's types don't take as they are.
        const ChargesList: FunctionComponent<{ client?: { id: string; name: string } }> = (await import("@/components/charges/ChargesList")).default
        render(h(ChargesList, { client: { id: "k1", name: "Al Noor" } }))
        expect(asked("/api/charges").get("limit")).toBe("5")
        expect(asked("/api/charges").get("clientId")).toBe("k1")
        state.keys = []
        render(h(ChargesList, {}))
        expect(asked("/api/charges").get("limit")).toBe("20")
    })

    it("ask for the latest 5 records on a client's page, and 20 on a section's and on Records (CLIENTS_PLAN.md §9.1)", async () => {
        const { default: RecordsList } = await import("@/components/records/RecordsList")
        render(h(RecordsList, { clientId: "k1", recent: true }))
        expect(asked("/api/records").toString()).toBe("page=1&limit=5&recent=1&clientId=k1")
        state.keys = []
        render(h(RecordsList, { clientId: "k1", section: { id: "s1", title: "Licences", kind: "DOCUMENTS", records: 0 } }))
        expect(asked("/api/records").toString()).toBe("page=1&limit=20&clientId=k1&sectionId=s1")
        state.keys = []
        render(h(RecordsList, {}))
        expect(asked("/api/records").get("limit")).toBe("20")
    })
})

describe("a client's latest records", () => {
    it("are a row each, with the section and the expiry date, and no search or filters (CLIENTS_PLAN.md §9.1)", async () => {
        const record = {
            id: "r1", content: "Trade licence", files: [], earlierFiles: [], renewal: "in_progress", renewalRequestId: null, clientArchived: false, expiryDate: "2027-01-20", expiry: "soon", reminderDays: null,
            createdAt: "2026-11-01T09:00:00Z", lastEditedAt: null, createdBy: null, lastEditedBy: null, createdBySuperAdmin: false, lastEditedBySuperAdmin: false,
            section: { id: "s1", title: "Licences", kind: "DOCUMENTS" }, client: { id: "k1", name: "Al Noor" },
        }
        state.swr["/api/records?"] = { data: { data: [record], total: 40, totalPages: 8 } }
        const { default: RecordsList } = await import("@/components/records/RecordsList")
        const html = render(h(RecordsList, { clientId: "k1", recent: true }))
        expect(html).toContain(`<ul class="ui-panel ui-rows" aria-label="${en.records_latest}">`)
        expect(html).toContain("<bdi>Licences</bdi>")
        expect(html).toContain("20 Jan 2027")
        expect(html).toContain(en.records_renewal_in_progress)
        expect(html).not.toContain("ui-filterbar")
        expect(html).not.toContain("ui-pager")
    })
})

describe("a client's sections", () => {
    const card = async (n: number) => {
        const { default: SectionsCard } = await import("@/components/records/SectionsCard")
        return render(h(SectionsCard, { clientId: "k1", sections: upTo(n).map(i => ({ id: `s${i}`, title: `Section no. ${i}`, kind: "DOCUMENTS" as const, records: 0 })), onChanged: () => {} }))
    }

    it("are five to a page, with the pager right after them", async () => {
        const html = await card(7)
        expect(html).toContain("<bdi>Section no. 5</bdi>")
        expect(html).not.toContain("<bdi>Section no. 6</bdi>")
        expect(html).toContain(`</ul><div class="ui-pager">`)
        // Each opens its own page, and says what it holds (CLIENTS_PLAN.md §9.1).
        expect(html).toContain('href="/dashboard/clients/k1/sections/s5"')
        expect(times(html, en.records_kind_DOCUMENTS)).toBe(5)
    })

    it("have no pager while they fit one page", async () => {
        const html = await card(5)
        expect(html).toContain("<bdi>Section no. 5</bdi>")
        expect(html).not.toContain("ui-pager")
    })
})

describe("the people who sign in", () => {
    const section = async (n: number) => {
        state.swr["/api/client-accounts?"] = {
            data: {
                client: { id: "k1", name: "Al Noor", archived: false }, max: 20,
                people: upTo(n).map(i => ({ id: `p${i}`, name: `Person ${i}`, email: `person${i}@example.com`, state: "active", invitedAt: "2026-11-19T09:00:00Z", lastSignInAt: null, language: "ar" })),
            },
        }
        const { default: ClientPeople } = await import("@/components/client-accounts/ClientPeople")
        return render(h(ClientPeople, { clientId: "k1", archived: false }))
    }

    it("are five to a page, with how many there are, in the list's own panel", async () => {
        const html = await section(7)
        expect(html).toContain("person5@example.com")
        expect(html).not.toContain("person6@example.com")
        expect(html).toContain(`<div class="ui-panel"><ul class="ui-rows" aria-label="${en.client_people_title}">`)
        expect(html).toContain(`</ul><div class="ui-pager"><span>7 people</span>`)
    })

    it("have no pager while they fit one page", async () => {
        const html = await section(5)
        expect(html).toContain("person5@example.com")
        expect(html).toContain(`<ul class="ui-panel ui-rows" aria-label="${en.client_people_title}">`)
        expect(html).not.toContain("ui-pager")
    })
})

describe("a client's issued statements", () => {
    const card = async (n: number) => {
        state.swr["/api/charges/statement/issued?"] = {
            data: {
                client: { name: "Al Noor", nameAr: null },
                rows: upTo(n).map(i => ({
                    id: `i${i}`, number: 100 + i, period: { from: "2026-10-01", to: "2026-10-31" }, issuedOn: "2026-11-02", approvedOn: null, withReceipts: true,
                    totals: { charged: 100, stillDue: 100 }, issuer: null, canApprove: false, canUnapprove: false, canDelete: false,
                })),
            },
        }
        const { IssuedStatements } = await import("@/components/charges/IssuedStatements")
        return render(h(IssuedStatements, { clientId: "k1", enabled: true, onView: () => {}, onDelete: () => {} }))
    }
    const named = (i: number) => en.portal_statement_number.replace("{n}", String(100 + i))

    it("are five to a page, all of them counted in the card's heading", async () => {
        const html = await card(7)
        expect(html).toContain("7 statements")
        // In the table and on the phone's cards.
        expect(times(html, named(5))).toBe(2)
        expect(html).not.toContain(named(6))
        expect(html).toContain("ui-pager")
    })

    it("have no pager while they fit one page", async () => {
        const html = await card(5)
        expect(times(html, named(5))).toBe(2)
        expect(html).not.toContain("ui-pager")
    })
})

describe("the pager at a card's foot", () => {
    it("takes the place of the rows' own edge-to-edge foot", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css).toMatch(/\.ui-card > \.ui-rows-flush:has\(\+ \.ui-pager\) \{\s*margin-block-end: calc\(-1 \* var\(--space-3\)\);/)
        expect(css).toMatch(/\.ui-card > \.ui-rows-flush \+ \.ui-pager \{\s*margin: 0 calc\(-1 \* var\(--card-pad-inline\)\) calc\(-1 \* var\(--card-pad-block\)\);/)
    })
})
