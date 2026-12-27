import { describe, it, expect, vi, beforeEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { countParam } from "./plural"
import { noticeDate, noticeNumber, noticeTime, renderNotice, type NoticeParam } from "./notice"
import { staleLines, type TaxNoticeRow } from "./tax-notices"

/**
 * From the Tax Authority on a client's page (TAX_SERVER_BUILD_PLAN.md, Task
 * 13), as the approved mockups draw it, and the words staff are told with.
 */

const state = { locale: "en" as "en" | "ar", params: "", swr: {} as any, keys: [] as any[] }
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/dashboard/clients/k1", useSearchParams: () => new URLSearchParams(state.params) }))
vi.mock("swr", () => ({ default: (key: any) => { state.keys.push(key); return { data: undefined, error: undefined, isValidating: false, mutate: async () => {}, ...(state.swr.body ? { data: { scope: "k1", url: key[0], body: { data: state.swr.body } } } : {}), ...(state.swr.error ? { error: state.swr.error } : {}) } } }))

const row = (over: Partial<TaxNoticeRow> = {}): TaxNoticeRow => ({ id: "n1", kind: "LETTERS", number: "4471023", title: "Notice of inspection", text: null, importance: null, day: "2026-12-23", fileReady: true, ...over })
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim()
async function drawn(body: unknown, { locale = "en", params = "", error = null }: { locale?: "en" | "ar"; params?: string; error?: unknown } = {}) {
    Object.assign(state, { locale, params, keys: [], swr: { body, error } })
    const { default: TaxNotices } = await import("@/components/tax/TaxNotices")
    return renderToStaticMarkup(h(TaxNotices, { clientId: "k1" }))
}
const of = (notices: TaxNoticeRow[], over = {}) => ({ notices, total: notices.length, stale: [], ...over })

beforeEach(() => { state.keys = [] })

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
