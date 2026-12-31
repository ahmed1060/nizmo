import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { createElement as h, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "./strip-comments"
import { isPage, landed, pickedHere, readFrom, withValue, written, type Held } from "./address-state"
import { forgetOrigins, onPageShown, opened, pageShown, returnPlace, returnTo, type Origins } from "./return-place"
import { arrivedAt, GIVE_UP_MS, leavingFor, startsLeaving } from "./navigation-progress"

/**
 * Coming back to a list finds it as it was left (LATER_CHANGES_PLAN.md
 * §7.67): its page, search and filters are in its address, and the back link
 * of a page opened from it goes to that address. Made-up people and tasks.
 */

const state = { search: "", keys: [] as string[] }
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(state.search),
    usePathname: () => "/dashboard/clients",
}))
vi.mock("swr", () => ({
    default: (key: string | [string, string] | null) => {
        if (key) state.keys.push(Array.isArray(key) ? key[0] : key)
        return { data: undefined, error: undefined, isLoading: true, isValidating: false, mutate: async () => {} }
    },
    useSWRConfig: () => ({ mutate: () => {} }),
}))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null, triggerRefresh: () => {} }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "a1", role: "SUPER_ADMIN", companyId: "c1" } }, status: "authenticated" }) }))
vi.mock("@/lib/useCan", () => ({
    useViewer: () => ({ id: "a1", role: "SUPER_ADMIN", companyId: "c1" }),
    useCan: () => ({ can: () => true, companyWide: () => true, scope: () => "COMPANY", canFor: () => true }),
}))
vi.mock("@/lib/features/useFeatures", () => ({ useFeatures: () => ({ has: () => true }) }))
vi.mock("@/lib/useModules", () => ({ useModules: () => ({ label: (key: string) => key }) }))
vi.mock("@/components/LiveUpdates", () => ({ useLive: () => {}, useLiveOnline: () => {}, useWantedChannels: () => {} }))
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }))
vi.mock("@/components/locations/useClientOptions", () => ({ useClientOptions: () => ({ clients: [], loading: false, failed: false }) }))
vi.mock("@/components/locations/LocationForm", () => ({ default: () => null }))
vi.mock("@/components/charges/ChargeFeeDialog", () => ({ default: () => null }))
vi.mock("@/components/records/RecordForm", () => ({ default: () => null }))
vi.mock("@/components/records/RecordDialog", () => ({ default: () => null }))
vi.mock("@/components/records/RenewalDocument", () => ({ default: () => null }))
vi.mock("@/components/ui", async original => ({
    ...(await original<typeof import("@/components/ui")>()),
    Dialog: () => null,
    ConfirmDialog: () => null,
}))

/** What a list opened at this address asks the server for. */
async function asks(load: () => Promise<{ default: unknown }>, path: string, search: string, props: object = {}) {
    state.search = search
    state.keys = []
    renderToStaticMarkup(h((await load()).default as FunctionComponent<object>, props))
    const key = state.keys.find(k => k.startsWith(`${path}?`))
    expect(key, `${path} asked for`).toBeDefined()
    return Object.fromEntries(new URL(key!, "https://nizmo.test").searchParams)
}

beforeEach(() => {
    state.search = ""
    state.keys = []
})

describe("one of a list's choices, kept in its address", () => {
    const plain: Held = { value: "due", sent: [], here: false }

    it("is what the address says, where the list has it, and otherwise what the list opens on", () => {
        const statuses = (raw: string) => ["collected", "all"].includes(raw)
        expect(readFrom("collected", "due", statuses)).toBe("collected")
        expect(readFrom("nonsense", "due", statuses)).toBe("due")
        expect(readFrom("", "due", statuses)).toBe("due")
    })

    it("takes for a page only a whole number from 1", () => {
        for (const raw of ["1", "3", "120"]) expect(isPage(raw), raw).toBe(true)
        for (const raw of ["", "0", "-2", "2.5", "x", "1e3", "٣", "9999999999"]) expect(isPage(raw), raw).toBe(false)
    })

    it("leaves out of the address what the list opens on, and keeps the rest of the address", () => {
        expect(written("due", "due")).toBe("")
        expect(written("all", "due")).toBe("all")
        expect(withValue("?tab=charges&page=3", "status", "all")).toBe("?tab=charges&page=3&status=all")
        expect(withValue("?tab=charges&page=3", "page", "")).toBe("?tab=charges")
        expect(withValue("?page=3", "page", "")).toBe("")
    })

    it("shows what's picked at once, and keeps it as the addresses it made land behind it", () => {
        const two = pickedHere(plain, "collected", "due")
        const three = pickedHere(two, "all", "due")
        expect(three).toEqual({ value: "all", sent: ["collected", "all"], here: true })
        const first = landed(three, "collected", "due")
        expect(first.value).toBe("all")
        expect(landed(first, "all", "due")).toEqual({ value: "all", sent: [], here: true })
        // The same one picked again is no change.
        expect(pickedHere(three, "all", "due")).toBe(three)
    })

    it("follows an address it didn't make: Back, or the side bar's link to the list as it opens", () => {
        const picked = landed(pickedHere(plain, "all", "due"), "all", "due")
        expect(landed(picked, "", "due")).toEqual({ value: "due", sent: [], here: false })
        expect(landed(picked, "collected", "due")).toEqual({ value: "collected", sent: [], here: false })
    })
})

describe("a list opened at an address with its place", () => {
    it("asks for that page, search and filters: Employees", async () => {
        const asked = await asks(() => import("@/app/(dashboard)/dashboard/employees/page"), "/api/users", "page=3&search=mona&status=ACTIVE&role=EMPLOYEE&sort=name_desc")
        expect(asked).toMatchObject({ page: "3", search: "mona", status: "ACTIVE", role: "EMPLOYEE", sort: "name", order: "desc" })
    })

    it("the Super Admin's lists: Companies, All users and the Super Admins", async () => {
        expect(await asks(() => import("@/app/(dashboard)/dashboard/companies/page"), "/api/companies", "show=all&page=2&search=nile&sort=name")).toMatchObject({ page: "2", filter: "all", search: "nile", sort: "name" })
        expect(await asks(() => import("@/app/(dashboard)/dashboard/all-users/page"), "/api/users", "page=4&search=omar&inCompany=c2&status=ACTIVE")).toMatchObject({ page: "4", search: "omar", companyId: "c2", status: "ACTIVE" })
        expect(await asks(() => import("@/app/(dashboard)/dashboard/super-admins/page"), "/api/super-admins", "page=2")).toMatchObject({ page: "2" })
    })

    it("Records and Locations on their own pages, and a reminder's link still opens on its filter", async () => {
        const records = () => import("@/components/records/RecordsList")
        expect(await asks(records, "/api/records", "page=2&search=licence&expiry=soon")).toMatchObject({ page: "2", search: "licence", expiry: "soon" })
        expect(await asks(records, "/api/records", "expiry=alert-expired")).toMatchObject({ page: "1", expiry: "expired" })
        expect(await asks(records, "/api/records", "expiry=alert-soon")).toMatchObject({ expiry: "alert-soon" })
        expect(await asks(records, "/api/records", "expiry=archived")).toMatchObject({ expiry: "archived" })
        expect(await asks(() => import("@/components/locations/LocationsList"), "/api/locations", "page=5&archived=1&client=k7")).toMatchObject({ page: "5", archived: "1", clientId: "k7" })
    })

    it("Records on one client's alone, by that client and not by the company picked, which lets go of it when it changes (Codex on #659)", async () => {
        const records = () => import("@/components/records/RecordsList")
        const every = await asks(records, "/api/records", "clientId=k1", { linkedCompanyId: "c2" })
        expect(every).toMatchObject({ companyId: "c2" })
        const one = await asks(records, "/api/records", "clientId=k1&page=2", { linkedCompanyId: "c2", only: { id: "k1", clear: () => {} } })
        expect(one).toMatchObject({ page: "2", clientId: "k1" })
        expect(one).not.toHaveProperty("companyId")
        const page = stripComments(readFileSync("app/(dashboard)/dashboard/records/page.tsx", "utf8"))
        expect(page).toContain("useCompanyChange(selectedCompanyId, () => { setClientId(''); setAdding(false) })")
        expect(stripComments(readFileSync("components/records/RecordsList.tsx", "utf8"))).toContain("useCompanyChange(companyId, () => { setPage(1); if (!clientId) setSectionId('') })")
    })

    it("a client's page, each of its lists under its own name, so one's page isn't another's", async () => {
        const at = "records.page=2&locations.page=3&charges.page=4&charges.status=all&page=9"
        expect(await asks(() => import("@/components/records/RecordsList"), "/api/records", at, { clientId: "k1" })).toMatchObject({ page: "2", clientId: "k1" })
        expect(await asks(() => import("@/components/locations/LocationsList"), "/api/locations", at, { clientId: "k1" })).toMatchObject({ page: "3", clientId: "k1" })
        expect(await asks(() => import("@/components/charges/ChargesList"), "/api/charges", at, { client: { id: "k1", name: "Nile" } })).toMatchObject({ page: "4", status: "all", clientId: "k1" })
    })

    it("Charged to clients still opens on what's due, and only takes from an address what its filters have", async () => {
        const charges = () => import("@/components/charges/ChargesList")
        expect(await asks(charges, "/api/charges", "tab=charges")).toMatchObject({ page: "1", status: "due" })
        const odd = await asks(charges, "/api/charges", "tab=charges&page=x&status=paid&dateFrom=yesterday")
        expect(odd).toMatchObject({ page: "1", status: "due" })
        expect(odd).not.toHaveProperty("dateFrom")
        expect(await asks(charges, "/api/charges", "tab=charges&page=2&status=collected&dateFrom=2026-12-01&dateTo=2026-12-31&client=k1"))
            .toMatchObject({ page: "2", status: "collected", dateFrom: "2026-12-01", dateTo: "2026-12-31", clientId: "k1" })
    })
})

describe("every list with pages", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [])

    it("keeps its page in the address, never to itself", () => {
        const lists = [...files("app"), ...files("components")].filter(file => /<Pager\b(?! page=\{1\} pageCount=\{1\})/.test(readFileSync(file, "utf8")))
        expect(lists.length).toBeGreaterThan(20)
        for (const file of lists) {
            // The building blocks' own page, which shows a pager and lists nothing.
            if (file.includes("ui-kit")) continue
            const src = stripComments(readFileSync(file, "utf8"))
            expect(src, file).not.toMatch(/\[\w*[pP]age, set\w*Page\] = useState/)
            expect(src, file).toMatch(/useAddressPage|usePaged|useListAddress|go\(\{ page/)
        }
    })
})

describe("the way back to a list", () => {
    const LIST = "/dashboard/tasks?status=PENDING&search=pump&page=3"
    const walk = (...addresses: string[]) => addresses.slice(1).reduce((kept, to, i) => opened(kept, addresses[i], to), {} as Origins)

    it("is the list as it was left", () => {
        const kept = walk(LIST, "/dashboard/tasks/t1")
        expect(returnTo(kept, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe(LIST)
    })

    it("is still that, past the pages under it: its Edit page, and a task it links to and back", () => {
        const edited = walk("/dashboard/obligations?page=2", "/dashboard/obligations/o1", "/dashboard/obligations/o1/edit", "/dashboard/obligations/o1")
        expect(returnTo(edited, "/dashboard/obligations/o1", "/dashboard/obligations")).toBe("/dashboard/obligations?page=2")
        const nested = walk(LIST, "/dashboard/tasks/t1", "/dashboard/tasks/t2")
        expect(returnTo(nested, "/dashboard/tasks/t2", "/dashboard/tasks")).toBe(LIST)
        const again = opened(nested, "/dashboard/tasks/t2", "/dashboard/tasks/t1")
        expect(returnTo(again, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe(LIST)
    })

    it("is the list as last left, when the same task is opened again from another place in it", () => {
        const kept = walk(LIST, "/dashboard/tasks/t1", LIST, "/dashboard/tasks?page=7", "/dashboard/tasks/t1")
        expect(returnTo(kept, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks?page=7")
    })

    it("is the list as it opens for a page opened from somewhere else, or by its address", () => {
        expect(returnTo({}, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks")
        const home = walk(LIST, "/dashboard/tasks/t9", "/dashboard", "/dashboard/tasks/t1")
        expect(returnTo(home, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks")
        // Opened from Home, back to the list by the link, filtered there, and opened again: the filtered list.
        const later = walk("/dashboard", "/dashboard/tasks/t1", "/dashboard/tasks", LIST, "/dashboard/tasks/t1")
        expect(returnTo(later, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe(LIST)
    })

    it("is the tab a link names, not another tab of the same page", () => {
        const kept = walk("/dashboard/costs?tab=advances&page=2&holding=1", "/dashboard/cash-advances/u1")
        expect(returnTo(kept, "/dashboard/cash-advances/u1", "/dashboard/costs?tab=advances")).toBe("/dashboard/costs?tab=advances&page=2&holding=1")
        expect(returnTo(kept, "/dashboard/cash-advances/u1", "/dashboard/costs?tab=charges")).toBe("/dashboard/costs?tab=charges")
        // Someone's only tab isn't named in the address.
        const only = walk("/dashboard/costs?page=2", "/dashboard/cash-advances/u1")
        expect(returnTo(only, "/dashboard/cash-advances/u1", "/dashboard/costs?tab=advances")).toBe("/dashboard/costs?page=2&tab=advances")
    })

    it("leaves out what an address says once, and the company in view, which the top bar keeps", () => {
        const kept = walk("/dashboard/tasks?page=2&highlight=t1&company=Nile+Works", "/dashboard/tasks/t1")
        expect(returnTo(kept, "/dashboard/tasks/t1?company=Nile+Works", "/dashboard/tasks")).toBe("/dashboard/tasks?page=2")
        // Another company picked meanwhile: its own list, as it opens.
        expect(returnTo(kept, "/dashboard/tasks/t1?company=Delta+Sites", "/dashboard/tasks")).toBe("/dashboard/tasks")
    })

    it("never leads anywhere but to the list its link names", () => {
        for (const from of ["https://elsewhere.test/dashboard/tasks?page=2", "//elsewhere.test/dashboard/tasks?page=2", "/dashboard/tasks?page=2#x"]) {
            expect(returnTo({ "/dashboard/tasks/t1": from }, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks?page=2")
        }
        expect(returnTo({ "/dashboard/tasks/t1": "/dashboard/clients?page=2" }, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks")
        // Two that say they were opened from each other end at the list as it opens.
        expect(returnTo({ "/dashboard/tasks/t1": "/dashboard/tasks/t2", "/dashboard/tasks/t2": "/dashboard/tasks/t1" }, "/dashboard/tasks/t1", "/dashboard/tasks")).toBe("/dashboard/tasks")
    })

    it("keeps the last 50 pages opened", () => {
        const kept = Array.from({ length: 60 }, (_, i) => `/dashboard/tasks/t${i}`).reduce((k, to) => opened(k, LIST, to), {} as Origins)
        expect(Object.keys(kept)).toHaveLength(50)
        expect(returnTo(kept, "/dashboard/tasks/t59", "/dashboard/tasks")).toBe(LIST)
        expect(returnTo(kept, "/dashboard/tasks/t0", "/dashboard/tasks")).toBe("/dashboard/tasks")
    })
})

describe("the way back, kept for the tab", () => {
    const location = { pathname: "/dashboard/tasks/t1", search: "" }
    const store: Record<string, string> = {}
    beforeEach(() => {
        for (const key of Object.keys(store)) delete store[key]
        vi.stubGlobal("window", {
            location,
            sessionStorage: { getItem: (key: string) => store[key] ?? null, setItem: (key: string, value: string) => { store[key] = value } },
        })
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it("is noted as a link is followed, and told to a back link already drawn", () => {
        let told = 0
        const stop = onPageShown(() => { told++ })
        pageShown("/dashboard/tasks/t1", "/dashboard/tasks?page=3")
        expect(returnPlace("/dashboard/tasks")).toBe("/dashboard/tasks?page=3")
        expect(told).toBe(1)
        // Back or Forward to it opens nothing: it keeps the way back it had.
        pageShown("/dashboard/tasks/t1", null)
        expect(returnPlace("/dashboard/tasks")).toBe("/dashboard/tasks?page=3")
        stop()
        pageShown("/dashboard/tasks/t1", null)
        expect(told).toBe(2)
    })

    it("is forgotten as the app is opened afresh, and does without storage or with something else in it", () => {
        pageShown("/dashboard/tasks/t1", "/dashboard/tasks?page=3")
        forgetOrigins()
        expect(returnPlace("/dashboard/tasks")).toBe("/dashboard/tasks")
        for (const odd of ["not json", "null", "[1]", '{"/dashboard/tasks/t1":7}']) {
            store["nizmo:opened-from"] = odd
            expect(returnPlace("/dashboard/tasks"), odd).toBe("/dashboard/tasks")
        }
        vi.stubGlobal("window", { location, get sessionStorage(): never { throw new Error("refused") } })
        expect(() => pageShown("/dashboard/tasks/t1", "/dashboard/tasks?page=3")).not.toThrow()
        expect(returnPlace("/dashboard/tasks")).toBe("/dashboard/tasks")
    })

    it("is what every page's back link, and what leaves an item's page for its list, goes by", () => {
        const read = (file: string) => stripComments(readFileSync(file, "utf8"))
        expect(read("components/ui/Blocks.tsx")).toContain("{back && <BackLink href={back.href} label={back.label} />}")
        expect(read("app/(dashboard)/layout.tsx")).toContain("<ReturnPlaces />")
        const task = read("app/(dashboard)/dashboard/tasks/[id]/client.tsx")
        expect(task).toContain("router.push(nested?.originalHref ?? returnPlace('/dashboard/tasks'))")
        expect(task).not.toContain("router.push('/dashboard/tasks')")
        expect(read("app/(dashboard)/dashboard/obligations/[id]/client.tsx")).toContain("router.push(returnPlace('/dashboard/obligations'))")
    })
})

describe("a link already pressed", () => {
    it("isn't called off by its list's address changing, for as long as it may still be on its way", () => {
        const here = { pathname: "/dashboard/clients", search: "?page=2" }
        const item = { pathname: "/dashboard/clients/k1", search: "" }
        expect(leavingFor(here, 0)).toBe(0)
        startsLeaving(here, 1000)
        expect(leavingFor(here, 1500)).toBe(GIVE_UP_MS - 500)
        // The list's own address landing meanwhile isn't an arrival.
        arrivedAt(here)
        expect(leavingFor(here, 1500)).toBe(GIVE_UP_MS - 500)
        // On another page, or given up on.
        expect(leavingFor(item, 1500)).toBe(0)
        expect(leavingFor(here, 1000 + GIVE_UP_MS)).toBe(0)
    })

    it("is over once its page is there: straight back on the list, what's picked is kept again (Codex on PR 589)", () => {
        const here = { pathname: "/dashboard/clients", search: "?page=2" }
        startsLeaving(here, 1000)
        arrivedAt({ pathname: "/dashboard/clients/k1", search: "" })
        expect(leavingFor(here, 1500)).toBe(0)
        expect(readFileSync("components/NavigationProgress.tsx", "utf8")).toMatch(/useEffect\(\(\) => \{\s+shown\.current = \{ pathname, search \}\s+arrivedAt\(window\.location\)\s+\}, \[pathname, search\]\)/)
    })
})
