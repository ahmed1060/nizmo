import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import type { ListedLocation, LocationFindings, LocationsListed } from "./task-location-flags"

/**
 * The Super Admin's trial of the signs of a fake location on tasks
 * (LATER_CHANGES_PLAN.md §7.83): each new location with a mark for each
 * check, its detail, and the page's two switches.
 */

const state = {
    locale: "en" as "en" | "ar", viewer: { id: "sa1", role: "SUPER_ADMIN" } as Record<string, unknown>, search: "", company: "",
    swr: {} as Record<string, { data?: unknown; error?: unknown }>, keys: [] as (string | null)[],
}
vi.mock("@/lib/useCan", () => ({ useViewer: () => state.viewer, useCan: () => ({ can: () => true }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.search), usePathname: () => "/dashboard/task-locations", useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({
    useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }),
}))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: state.company || null }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (node: unknown) => node }))
vi.mock("swr", () => ({
    default: (key: string | [string, string] | null) => {
        const url = Array.isArray(key) ? key[0] : key
        state.keys.push(url)
        const loaded = url ? state.swr[url] ?? {} : {}
        const data = loaded.data === undefined ? undefined : Array.isArray(key) ? { scope: key[1], url, body: loaded.data } : loaded.data
        return { error: undefined, isValidating: false, mutate: async () => {}, ...loaded, data }
    },
}))

const LIST = "/api/admin/task-locations?page=1&limit=20"
const SETTINGS = "/api/system-settings"
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;")
const found = (f: Partial<LocationFindings> = {}): LocationFindings => ({ repeated: false, repeatOf: null, vpn: false, network: null, place: "Tahrir Street, Giza", verdict: "CORRECT", meters: 21, phone: null, ...f })
const sent = (l: Partial<ListedLocation> = {}): ListedLocation => ({
    id: "l1", sentAt: "2027-01-12T08:42:00.000Z", platform: null, mocked: null, verified: null, proofReason: null,
    latitude: 30.0382164, longitude: 31.2117305, accuracyMeters: 14.62, ip: "203.0.113.24", place: "Tahrir Street, Giza", verdict: "CORRECT",
    user: { firstName: "Karim", lastName: "Adel", firstNameAr: "كريم", lastNameAr: "عادل" }, company: { name: "Nile Audit", nameAr: "النيل للمراجعة" },
    task: { id: "t1", title: "VAT return" }, repeats: null, findings: found(), ...l,
})
const counts = { repeated: 1, accuracy: 0, vpn: 0, simulated: 1, app: 1, none: 4 }
const listed = (data: ListedLocation[], extra: Partial<LocationsListed> = {}) => ({ data: { data: { data, total: data.length, page: 1, totalPages: 1, counts, none: false, ...extra } } })
const settings = (taskLocationAppCheck = true, showTaskLocationSigns = false) => ({ data: { data: { taskLocationAppCheck, showTaskLocationSigns } } })

async function render(swr: typeof state.swr, options: { locale?: "en" | "ar"; viewer?: Record<string, unknown>; search?: string; company?: string } = {}) {
    Object.assign(state, { swr: { [SETTINGS]: settings(), ...swr }, keys: [], locale: options.locale ?? "en", search: options.search ?? "", company: options.company ?? "", viewer: options.viewer ?? { id: "sa1", role: "SUPER_ADMIN" } })
    vi.stubGlobal("document", { body: {} })
    try {
        const { default: TaskLocationsPage } = await import("@/app/(dashboard)/dashboard/task-locations/page")
        return renderToStaticMarkup(h(TaskLocationsPage))
    } finally {
        vi.unstubAllGlobals()
    }
}
async function detail(location: ListedLocation, locale: "en" | "ar" = "en") {
    Object.assign(state, { locale })
    vi.stubGlobal("document", { body: {} })
    try {
        const { default: TaskLocationDetails } = await import("@/components/TaskLocationDetails")
        return renderToStaticMarkup(h(TaskLocationDetails, { location, onClose: () => {} }))
    } finally {
        vi.unstubAllGlobals()
    }
}
/** A mark as it's drawn: its meaning, then its words. */
const marks = (html: string) => [...html.matchAll(/class="ui-check-mark" data-tone="(\w+)">.*?<\/span><span>(.*?)<\/span>(?:<\/span>)?/g)].map(m => `${m[1]}: ${m[2].replace(/<[^>]+>/g, "")}`)

beforeAll(async () => { await import("@/app/(dashboard)/dashboard/task-locations/page") }, 120000)

describe("the page", () => {
    it("is closed to everyone else, and asks the server nothing for them", async () => {
        const html = await render({ [LIST]: listed([sent()]) }, { viewer: { id: "a1", role: "ADMIN", companyId: "c1" } })
        expect(html).not.toContain("Karim")
        expect(state.keys.every(k => k === null)).toBe(true)
    })

    it("has a mark for each check beside each location, in its table and on its phone card, and says where it came from", async () => {
        const html = await render({ [LIST]: listed([sent(), sent({ id: "l2", platform: "ANDROID", mocked: true, verified: false, proofReason: "MISSING", accuracyMeters: 0.01, findings: found({ repeated: true }) })]) })
        const browser = ["good: Not repeated", "good: ±15 m", "neutral: No data", "neutral: Doesn&#x27;t apply", "neutral: Doesn&#x27;t apply"]
        const app = ["problem: Repeated", "problem: ±0.01 m", "neutral: No data", "problem: Simulated", "problem: Not verified"]
        expect(marks(html)).toEqual([...browser, ...app, ...browser, ...app])
        expect(html).toContain(en.tloc_from_browser)
        expect(html).toContain(en.tloc_from_app)
        expect(html.match(/<dl class="ui-location-checks">/g)).toHaveLength(2)
        expect(html).toContain("Nile Audit")
        expect(html).not.toContain("style=")
    })

    it("counts each check's in a pill, and says which is shown", async () => {
        const html = await render({ [LIST.replace("limit=20", "limit=20&show=repeated")]: listed([sent()]) }, { search: "show=repeated" })
        expect(html.match(/class="ui-status-count /g)).toHaveLength(6)
        expect(html).toMatch(new RegExp(`aria-pressed="true">.*?<span>${en.tloc_show_repeated}</span><span class="ui-status-count-n">1</span>`))
        expect(html).toContain(esc(en.tloc_showing.replace("{sign}", en.tloc_show_repeated)))
    })

    it("asks for what its address holds, in the company the top bar picked, and leaves that company's name out", async () => {
        const asked = "/api/admin/task-locations?page=2&limit=20&from=app&search=karim&startDate=2027-01-01&endDate=2027-01-12&companyId=c1"
        const html = await render({ [asked]: listed([sent()], { page: 2, totalPages: 2 }) }, { search: "page=2&from=app&search=karim&startDate=2027-01-01&endDate=2027-01-12", company: "c1" })
        expect(state.keys).toContain(asked)
        expect(html).toContain("Karim Adel")
        expect(html).not.toContain("Nile Audit")
    })

    it("shows each time in Cairo, where its days are picked, wherever the reader is", async () => {
        // 22:30 UTC on the 10th: half past midnight on the 11th there, the day the filter finds it under.
        const late = sent({ sentAt: "2027-01-10T22:30:00.000Z" })
        for (const html of [await render({ [LIST]: listed([late]) }), await detail(late)]) {
            expect(html).toContain("11 January 2027")
            expect(html).toContain("00:30")
            expect(html).not.toContain("10 January 2027")
        }
    })

    it("keeps the detail open on the location as the list last had it", () => {
        const page = readFileSync("app/(dashboard)/dashboard/task-locations/page.tsx", "utf8")
        expect(page).toContain("const openedNow = opened ? listed?.data.find(l => l.id === opened.id) : undefined")
        expect(page).toContain("useAdjustOnChange([openedNow], () => { if (openedNow) setOpened(openedNow) })")
    })

    it("starts empty, with nothing to narrow and its switches still there", async () => {
        const html = await render({ [LIST]: listed([], { none: true }) })
        expect(html).toContain(en.tloc_none)
        expect(html).toContain(esc(en.tloc_none_hint))
        expect(html).not.toContain("ui-filterbar")
        expect(html).not.toContain("ui-status-counts")
        expect(html).toContain(en.tloc_app_switch)
        const unmatched = await render({ [`${LIST}&search=x`]: listed([]) }, { search: "search=x" })
        expect(unmatched).toContain(en.tloc_none_match)
        expect(unmatched).toContain("ui-filterbar")
    })

    it("says so when it didn't load", async () => {
        expect(await render({ [LIST]: { error: new Error("x") } })).toContain(esc(en.tloc_load_failed))
    })

    it("is in the system's words in Arabic, with its digits", async () => {
        const html = await render({ [LIST]: listed([sent()]) }, { locale: "ar" })
        expect(html).toContain("كريم عادل")
        expect(marks(html).slice(0, 4)).toEqual(["good: غير مكررة", "good: ±١٥ م", "neutral: بلا بيانات", "neutral: لا ينطبق"])
    })
})

describe("its switches", () => {
    it("say which is on, and what pressing does", async () => {
        const html = await render({ [LIST]: listed([sent()]), [SETTINGS]: settings(true, false) })
        expect(html).toContain(`aria-label="${esc(`${en.settings_turn_off}: ${en.tloc_app_switch}`)}"`)
        expect(html).toContain(`aria-label="${esc(`${en.settings_turn_on}: ${en.tloc_mark_switch}`)}"`)
        expect(html).toContain(esc(en.tloc_app_switch_on))
        expect(await render({ [LIST]: listed([sent()]), [SETTINGS]: settings(false, true) })).toContain(esc(en.tloc_app_switch_off))
    })
})

describe("one location's detail", () => {
    it("says whose, where, when and how it was checked, then each check", async () => {
        const html = await detail(sent())
        for (const words of ["Karim Adel", "Nile Audit", "VAT return", "Tahrir Street, Giza", en.verified_correct_title, "21 m from the place", en.tloc_source_browser, "30.0382164, 31.2117305", "±14.62 m", "203.0.113.24"]) expect(html, words).toContain(words)
        expect(html).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=30.0382164,31.2117305"')
        expect(marks(html)).toEqual(["good: Not repeated", "good: As usual", "neutral: No data", "neutral: Doesn&#x27;t apply to a browser", "neutral: Doesn&#x27;t apply to a browser"])
    })

    it("puts the location it repeats beside it, and keeps its day when that one's task is gone", async () => {
        const repeated = sent({ findings: found({ repeated: true }), repeats: { at: "2027-01-05T07:58:00.000Z", task: { id: "t0", title: "Collect papers" } } })
        const html = await detail(repeated)
        expect(html).toContain(esc(en.tloc_repeated_body))
        expect(html).toContain("Collect papers")
        expect(html.match(/30\.0382164, 31\.2117305/g)).toHaveLength(2)
        const gone = await detail({ ...repeated, repeats: { at: "2027-01-05T07:58:00.000Z", task: null } })
        expect(gone).toContain(en.tloc_earlier_one)
        expect(gone).toContain("5 January 2027")
    })

    it("says what the network is once a service says, and why the app wasn't vouched for", async () => {
        const html = await detail(sent({
            platform: "ANDROID", mocked: true, verified: false, proofReason: "DEVICE_NOT_TRUSTED",
            findings: found({ vpn: true, network: { vpn: true, provider: "Northline Hosting", country: "NL", service: "Northline VPN" }, phone: "Galaxy A54" }),
        }))
        for (const words of ["Northline Hosting", "Netherlands", "Northline VPN", "Galaxy A54", esc(en.tloc_simulated_body), esc(en.tloc_reason_device)]) expect(html, words).toContain(words)
        // A reason with no words of its own says the proof didn't match, and a service that didn't answer, that it couldn't be checked.
        const other = await detail(sent({ platform: "IOS", mocked: null, verified: false, proofReason: "BAD_SIGNATURE", findings: found({ network: { failed: true } }) }))
        expect(other).toContain(esc(en.tloc_reason_mismatch))
        expect(marks(other)).toEqual(["good: Not repeated", "good: As usual", "neutral: Couldn&#x27;t be checked", "neutral: No data", "problem: Not verified"])
    })

    it("is drawn from a row from before the checks were kept", async () => {
        const html = await detail(sent({ findings: null, latitude: null, longitude: null, accuracyMeters: null, ip: null, place: null, verdict: null }))
        expect(marks(html).slice(0, 3)).toEqual(["neutral: No data", "neutral: No data", "neutral: No data"])
        expect(html).not.toContain("null")
    })
})
