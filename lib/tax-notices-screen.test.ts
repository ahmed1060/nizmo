import { describe, it, expect, vi, beforeEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { countParam } from "./plural"
import { noticeDate, noticeNumber, noticeTime, renderNotice, type NoticeParam } from "./notice"
import { staleLines, type PortalTaxNotice, type TaxNoticeRow } from "./tax-notices"
import { NIZMO_MESSAGES } from "./client-message-template"
import { encodeGrants } from "./permissions/grants"

/**
 * From the Tax Authority on a client's page (TAX_SERVER_BUILD_PLAN.md, Task
 * 13), as the approved mockups draw it, and the words staff are told with.
 */

const person = (...permissions: string[]) => ({ id: "u1", role: "ADMIN", companyId: "c1", grants: encodeGrants(Object.fromEntries(permissions.map(p => [p, "COMPANY"])) as any) })
const state = { locale: "en" as "en" | "ar", params: "", swr: {} as any, keys: [] as any[], user: person("tax.view"), path: "/dashboard/clients/k1" }
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: state.user }, status: "authenticated" }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => state.path, useSearchParams: () => new URLSearchParams(state.params) }))
vi.mock("swr", () => ({ default: (key: any) => { state.keys.push(key); return { data: undefined, error: undefined, isValidating: false, mutate: async () => {}, ...(state.swr.body ? { data: { scope: "k1", url: key[0], body: { data: state.swr.body } } } : {}), ...(state.swr.error ? { error: state.swr.error } : {}), ...(typeof key === "string" && choices.answer ? { data: { data: choices.answer } } : {}) } } }))
const choices: { answer: unknown } = vi.hoisted(() => ({ answer: null as unknown }))

const row = (over: Partial<TaxNoticeRow> = {}): TaxNoticeRow => ({ id: "n1", kind: "LETTERS", number: "4471023", title: "Notice of inspection", text: null, importance: null, day: "2026-12-23", fileReady: true, visible: false, ...over })
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim()
async function drawn(body: unknown, { locale = "en", params = "", error = null, archived = false }: { locale?: "en" | "ar"; params?: string; error?: unknown; archived?: boolean } = {}) {
    Object.assign(state, { locale, params, keys: [], swr: { body, error } })
    const { default: TaxNotices } = await import("@/components/tax/TaxNotices")
    return renderToStaticMarkup(h(TaxNotices, { clientId: "k1", archived }))
}
const of = (notices: TaxNoticeRow[], over = {}) => ({ notices, total: notices.length, stale: [], ...over })

beforeEach(() => { state.keys = []; state.user = person("tax.view"); state.path = "/dashboard/clients/k1" })

describe("From the Tax Authority", () => {
    it("has each line's kind, subject and date, a letter's number, and a word where its file isn't there", async () => {
        const html = await drawn(of([row({ fileReady: false }), row({ id: "n2", kind: "ALERTS", number: "made-up", title: "Return due", text: "The November return is due", importance: "High", day: null })]))
        expect(text(html)).toContain("From the Tax Authority All Letters Alerts Notifications")
        expect(text(html)).toContain("Official letter Notice of inspection No. 4471023 Its file isn't on the server yet 23 Dec 2026")
        expect(html).toContain('<bdi dir="ltr" class="ui-num">4471023</bdi>')
        expect(text(html)).toContain("Alert Return due The November return is due Importance on the portal: High")
        // Only a letter's number is the portal's own.
        expect(html).not.toContain("made-up")
        expect(text(html)).toContain("2 items")
        const arabic = text(await drawn(of([row({ fileReady: false })]), { locale: "ar" }))
        expect(arabic).toContain("من مصلحة الضرائب الكل الخطابات التنبيهات الإشعارات")
        expect(arabic).toContain("خطاب رسمي Notice of inspection رقم 4471023 لم يُحمَّل ملفه على الخادم بعد ٢٣ ديسمبر ٢٠٢٦")
    })

    it("says a text once, and starts a long one at two lines", async () => {
        expect(text(await drawn(of([row({ kind: "BELL", title: "Received", text: "Received" })]))).match(/Received/g)).toHaveLength(2) // The table's and the card's.
        // Show more waits for the screen to say the two lines cut it.
        const html = await drawn(of([row({ kind: "BELL", title: "Received", text: "word ".repeat(60).trim() })]))
        expect(html).toContain("ui-hint ui-clamp")
        expect(html).not.toContain("Show more")
    })

    it("asks for the kind and page its address names", async () => {
        const html = await drawn(of([]), { params: "notices.kind=ALERTS&notices.page=2" })
        expect(state.keys[0][0]).toBe("/api/tax-notices?clientId=k1&kind=ALERTS&limit=5&page=2")
        expect(html).toMatch(/aria-pressed="true"[^>]*>Alerts</)
        expect(text(html)).toContain("No alerts yet")
        await drawn(of([]), { params: "notices.kind=CLAIMS" })
        expect(state.keys[0][0]).toBe("/api/tax-notices?clientId=k1&limit=5&page=1")
    })

    it("says what the last run couldn't read, and from when what's shown is", async () => {
        const stale = [{ kind: "LETTERS", readOn: "2026-12-20" }, { kind: "BELL", readOn: null }]
        const html = text(await drawn(of([row()], { stale })))
        expect(html).toContain("The last run couldn't read the letters. What's shown is from 20 Dec 2026.")
        expect(html).toContain("The last run couldn't read the notifications, and none have come yet.")
        expect(text(await drawn(of([row()], { stale }), { params: "notices.kind=ALERTS" }))).not.toContain("couldn't read")
        expect(staleLines((["LETTERS", "ALERTS", "BELL"] as const).map(kind => ({ kind, readOn: "2026-12-20" })), null)).toEqual([{ what: "ALL", readOn: "2026-12-20" }])
    })

    it("says when there is nothing, when it loads, and when it didn't load", async () => {
        expect(text(await drawn(of([])))).toContain("Nothing from the Tax Authority yet Official letters, alerts and notifications show here once the office's server sends them.")
        expect(text(await drawn(null))).toContain("Loading what the Tax Authority sent")
        expect(text(await drawn(null, { error: new Error("no") }))).toContain("What the Tax Authority sent couldn't be loaded Try again")
    })
})

describe("what of it the client sees, on a client's page", () => {
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]*from client|[^"]*to client|[^"]*للعميل|[^"]*العميل): [^"]*"/g)].map(m => m[1])

    it("is said on each line, with the button that changes it for whoever may update tax positions", async () => {
        const lines = of([row({ visible: true }), row({ id: "n2", number: "2" })])
        expect(text(await drawn(lines))).toContain("For the client")
        expect(text(await drawn(lines))).toMatch(/Visible to client.*Staff only/)
        expect(buttons(await drawn(lines))).toEqual([])
        state.user = person("tax.view", "tax.manage")
        const html = await drawn(lines)
        // The table's, then the cards'. The name says which line it is of.
        expect(buttons(html)).toEqual(["Hide from client", "Show to client", "Hide from client", "Show to client"])
        expect(html).toContain('aria-label="Hide from client: Notice of inspection"')
        const arabic = await drawn(lines, { locale: "ar" })
        expect(text(arabic)).toMatch(/لدى العميل.*ظاهر للعميل.*للموظفين فقط/)
        expect(buttons(arabic).slice(0, 2)).toEqual(["إخفاء عن العميل", "إظهار للعميل"])
    })

    it("can only be hidden for an archived client", async () => {
        state.user = person("tax.view", "tax.manage")
        expect(buttons(await drawn(of([row({ visible: true }), row({ id: "n2" })]), { archived: true }))).toEqual(["Hide from client", "Hide from client"])
    })
})

describe("From the Tax Authority, in the client's portal", () => {
    const line = (over: Partial<PortalTaxNotice> = {}): PortalTaxNotice => ({ id: "n1", kind: "LETTERS", number: "4471023", title: "Notice of inspection", text: null, day: "2026-12-23", isNew: true, ...over })
    const page = async (notices: PortalTaxNotice[], { locale = "en" as "en" | "ar", params = "", total = notices.length, kind = null as "ALERTS" | null, readOnly = false } = {}) => {
        Object.assign(state, { locale, params, path: "/portal/tax-authority" })
        const { PortalTaxNotices } = await import("@/components/portal/PortalTaxNotices")
        return renderToStaticMarkup(h(PortalTaxNotices, {
            list: { notices, total, updatedOn: "2026-12-24" }, kind, page: 1, client: "Nile Contracting", clientAr: "شركة النيل للمقاولات", person: "Hany", readOnly,
            accountant: { name: "Mona Adel", nameAr: null, whatsappNumber: "+201000000000" }, messages: NIZMO_MESSAGES,
        }))
    }

    it("has each line's kind, what's new, its title, a letter's number and its date, as the mockup draws it", async () => {
        const html = await page([line(), line({ id: "n2", kind: "ALERTS", number: null, title: "The November VAT return is due soon", day: "2026-12-22", isNew: false })])
        expect(text(html)).toBe("Nile Contracting From the Tax Authority Letters, alerts and notifications from the Tax Authority's portal, newest first. Last updated 24 Dec 2026. Contact the accountant"
            + " All Letters Alerts Notifications Official letter New Notice of inspection No. 4471023 23 Dec 2026 Alert The November VAT return is due soon 22 Dec 2026 For a copy of any letter, contact the accountant.")
        const arabic = text(await page([line()], { locale: "ar" }))
        expect(arabic).toContain("شركة النيل للمقاولات من مصلحة الضرائب الخطابات والتنبيهات والإشعارات من بوابة مصلحة الضرائب، الأحدث أولًا. آخر تحديث ٢٤ ديسمبر ٢٠٢٦.")
        expect(arabic).toContain("خطاب رسمي جديد Notice of inspection رقم 4471023 ٢٣ ديسمبر ٢٠٢٦ للحصول على نسخة من أي خطاب، يُرجى التواصل مع المحاسب.")
    })

    it("says so where a filter finds none, pages past ten, and offers a copy only beside a letter", async () => {
        expect(text(await page([], { params: "kind=ALERTS", kind: "ALERTS" }))).toContain("No alerts yet")
        const alerts = text(await page([line({ kind: "ALERTS", number: null })], { total: 24 }))
        expect(alerts).toContain("24 items")
        expect(alerts).not.toContain("For a copy")
    })

    it("lets a member of staff previewing it press nothing", async () => {
        expect(await page([line()], { readOnly: true })).toMatch(/<button[^>]*disabled=""[^>]*>.*Contact the accountant/)
    })

    it("is a tab only once something shows", async () => {
        Object.assign(state, { locale: "en", params: "", path: "/portal/tax-authority" })
        const { PortalTabs } = await import("@/components/portal/PortalTabs")
        expect(text(renderToStaticMarkup(h(PortalTabs, { fromAuthority: false })))).toBe("Tax position Documents Account statements")
        const html = renderToStaticMarkup(h(PortalTabs, { fromAuthority: true }))
        expect(text(html)).toBe("Tax position From the Tax Authority Documents Account statements")
        expect(html).toMatch(/href="\/portal\/tax-authority"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/portal\/tax-authority"/)
    })
})

describe("the choices on the Notifications tab", () => {
    const automatic = { LETTERS: true, ALERTS: false, BELL: true }
    const card = async (answer: unknown, locale: "en" | "ar" = "en") => {
        Object.assign(state, { locale, keys: [], swr: {} })
        choices.answer = answer
        const { default: TaxNoticeSettingsCard } = await import("@/components/tax-server/TaxNoticeSettingsCard")
        return renderToStaticMarkup(h(TaxNoticeSettingsCard, { companyId: "c1", superAdmin: false }))
    }
    const checked = (html: string) => [...html.matchAll(/<input[^>]*>/g)].map(m => m[0]).filter(i => i.includes('checked=""')).map(i => /value="(\w+)"/.exec(i)?.[1])

    it("are three, each with what it's now, and Save once one is changed", async () => {
        const html = await card({ automatic, mayChange: true, owners: [] })
        expect(state.keys).toContain("/api/company-messages/tax-notices")
        expect(text(html)).toContain("Official letters A line for each letter, without its file. Official letters Automatic When staff show it")
        expect(html.match(/type="radio"/g)).toHaveLength(6)
        expect(html.match(/checked=""/g)).toHaveLength(3)
        expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Save/)
        expect(text(html)).toContain("A change is for what comes after it. Claims always show to the client.")
        expect(checked(html).length).toBe(3)
    })

    it("are locked for an Admin where there's an owner, naming every one", async () => {
        const owners = [{ name: "Karim Fouad", nameAr: "كريم فؤاد" }, { name: "Mona Adel", nameAr: null }]
        const html = await card({ automatic, mayChange: false, owners })
        expect(text(html)).toContain("The company's owner changes these: Karim Fouad and Mona Adel.")
        expect(html.match(/type="radio"[^>]*disabled=""|disabled=""[^>]*type="radio"/g)).toHaveLength(6)
        expect(text(html)).not.toContain("Save")
        expect(text(await card({ automatic, mayChange: false, owners: owners.slice(0, 1) }, "ar"))).toContain("يغيّر هذه الاختيارات مالك الشركة: كريم فؤاد.")
    })
})

describe("what staff are told", () => {
    const said = (counts: [number, "new_letters" | "new_alerts" | "new_bell"][], locale: "en" | "ar") => {
        const [a, b, c] = counts.map(([n, word]) => countParam(n, word))
        const what: unknown = c ? { key: "notice_tax_three", params: { a, b, c } } : b ? { key: "notice_tax_two", params: { a, b } } : a
        const words = (key: string) => (locale === "ar" ? ar : en)[key as keyof typeof en]
        return renderNotice({ key: "notice_tax_from_run", params: { client: "Delta", what: what as NoticeParam } }, words, noticeDate(locale), noticeTime(locale), noticeNumber(locale))
    }
    it("in all six Arabic forms, and English's two", () => {
        expect([1, 2, 3, 11, 100].map(n => said([[n, "new_letters"]], "ar"))).toEqual([
            "وصل من مصلحة الضرائب للعميل Delta: خطاب جديد واحد.", "وصل من مصلحة الضرائب للعميل Delta: خطابان جديدان.", "وصل من مصلحة الضرائب للعميل Delta: ٣ خطابات جديدة.",
            "وصل من مصلحة الضرائب للعميل Delta: ١١ خطابًا جديدًا.", "وصل من مصلحة الضرائب للعميل Delta: ١٠٠ خطاب جديد.",
        ])
        expect([1, 2, 101].map(n => said([[n, "new_alerts"]], "en"))).toEqual(["From the Tax Authority for Delta: 1 new alert.", "From the Tax Authority for Delta: 2 new alerts.", "From the Tax Authority for Delta: 101 new alerts."])
        expect(said([[2, "new_letters"], [3, "new_alerts"], [1, "new_bell"]], "ar")).toBe("وصل من مصلحة الضرائب للعميل Delta: خطابان جديدان و٣ تنبيهات جديدة وإشعار جديد واحد.")
    })
})
