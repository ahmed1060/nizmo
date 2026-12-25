import { describe, it, expect, vi, beforeEach } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import { encodeGrants } from "./permissions/grants"

/**
 * The Client portal tab's Tax server card, and the Super Admin's switch above
 * it (TAX_SERVER_BUILD_PLAN.md, Task 3), as the approved mockups draw them.
 */

const NOW = new Date("2026-12-24T12:00:00")
const state = { locale: "en" as "en" | "ar", user: {} as any, swr: {} as Record<string, any>, keys: [] as (string | null)[] }
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: state.user }, status: "authenticated" }) }))
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => (state.locale === "ar" ? ar : en)[key as keyof typeof en] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/dashboard/settings", useSearchParams: () => new URLSearchParams("tab=client_portal") }))
vi.mock("@/lib/useHydrated", () => ({ useHydrated: () => true }))
vi.mock("@/lib/useNow", () => ({ useNow: () => NOW.getTime() }))
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (node: unknown) => node }))
// A dialog is drawn into the page's body.
vi.stubGlobal("document", { body: {} })
vi.mock("swr", () => ({ default: (key: string | null) => { state.keys.push(key); return { data: undefined, error: undefined, isValidating: false, mutate: async () => {}, ...(key ? state.swr[key] : {}) } } }))

const OWN = "/api/company-messages/server"
const person = (...permissions: string[]) => ({ id: "u1", role: "ADMIN", companyId: "c1", grants: encodeGrants(Object.fromEntries(permissions.map(p => [p, "COMPANY"])) as any) })
const server = (over = {}) => ({ id: "t1", name: "Head office server", health: "CONNECTED", codeExpiresAt: null, hostname: "OFFICE-SRV", version: "1.4.0", lastSentAt: new Date("2026-12-24T07:12:00").toISOString(), ...over })
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").replace(/ ([،,.])/g, "$1").trim()

async function card(data: unknown, locale: "en" | "ar" = "en") {
    state.locale = locale
    state.swr = { [OWN]: data }
    const { default: TaxServerCard } = await import("@/components/tax-server/TaxServerCard")
    return renderToStaticMarkup(h(TaxServerCard, { companyId: "c1", superAdmin: false }))
}
const having = (s: unknown) => ({ data: { data: { server: s } } })

beforeEach(() => { state.user = person("tax.manage_server"); state.keys = []; state.locale = "en" })

describe("the Tax server card", () => {
    it("says there is none, and offers to add one", async () => {
        expect(text(await card(having(null)))).toBe("Tax server Tax portal passwords stay on the office's server and never reach this page. No server yet Add it here, then type its code into the program on the office's server. Add the server")
        expect(text(await card(having(null), "ar"))).toContain("لا يوجد خادم بعد يُرجى إضافته هنا، ثم كتابة رمزه في البرنامج على خادم المكتب. إضافة الخادم")
    })

    it("waits for its code, with a new one a press away", async () => {
        const html = text(await card(having(server({ health: "WAITING", hostname: null, version: null, lastSentAt: null }))))
        expect(html).toContain("Head office server Waiting to connect Type its code into the program on the office's server to connect it. New code")
        expect(html).not.toContain("Nothing sent")
    })

    it("says when it last sent, and from which computer", async () => {
        const html = await card(having(server()))
        expect(text(html)).toContain("Head office server Connected Last sent today at 7:12 am Computer OFFICE-SRV, version 1.4.0")
        expect(html).toContain('<bdi dir="ltr" translate="no">OFFICE-SRV</bdi>')
        expect(text(html)).not.toContain("New code")
        expect(text(await card(having(server()), "ar"))).toMatch(/متصل آخر إرسال اليوم ٧:١٢ ص الكمبيوتر OFFICE-SRV، الإصدار 1\.4\.0/)
        expect(text(await card(having(server({ lastSentAt: new Date("2026-12-23T23:59:00").toISOString() }))))).toContain("Last sent 23 December 2026")
        expect(text(await card(having(server({ lastSentAt: null, version: null }))))).toContain("Connected Nothing sent yet. Computer OFFICE-SRV")
        expect(text(await card(having(server({ health: "PROBLEMS" }))))).toContain("Last run had problems")
    })

    it("says how long it has been silent, and what to check", async () => {
        const silent = having(server({ health: "SILENT", lastSentAt: new Date("2026-12-20T07:00:00").toISOString() }))
        expect(text(await card(silent))).toContain("Not heard from Last sent 20 December 2026, 4 days ago. Check that the office's server is on and connected to the internet.")
        expect(text(await card(silent, "ar"))).toContain("لم يتواصل آخر إرسال ٢٠ ديسمبر ٢٠٢٦، منذ ٤ أيام. يُرجى التأكد من أن خادم المكتب يعمل ومتصل بالإنترنت.")
    })

    it("isn't there for whoever may not see it, and says so when it only failed to load", async () => {
        expect(await card({ error: Object.assign(new Error("x"), { status: 404 }) })).toBe("")
        expect(text(await card({ error: Object.assign(new Error("x"), { status: 500 }) }))).toContain("The tax server didn't load")
        expect(text(await card({ ...having(server()), error: Object.assign(new Error("x"), { status: 500 }) }))).toContain("Head office server Connected")
    })

    it("shows the code left to right, never translated, with when it stops working", async () => {
        const { CodeDialog } = await import("@/components/tax-server/TaxServerCard")
        const html = renderToStaticMarkup(h(CodeDialog, { shown: { name: "Office", code: "ABCD-EFGH", expiresAt: "x" }, time: () => "11:45 am", onClose: () => {} }))
        expect(html).toMatch(/<p class="ui-code" dir="ltr" translate="no">ABCD-EFGH<\/p>/)
        expect(text(html)).toContain("The code works until 11:45 am.")
    })
})

describe("the Client portal tab", () => {
    const tab = async (user: any, on: boolean) => {
        state.user = user
        state.keys = []
        const { default: CompanySettingsTabs } = await import("@/components/CompanySettingsTabs")
        const html = text(renderToStaticMarkup(h(CompanySettingsTabs, { company: { id: "c1", name: "One", taxServerSetupByCompany: on } as any, onSaved: () => {}, tabs: ["client_portal"], superAdmin: user.role === "SUPER_ADMIN" })))
        return { switch: html.includes(en.tax_server_setup_label), server: state.keys.some(k => k?.startsWith(OWN)), messages: state.keys.some(k => k?.startsWith("/api/company-messages/emails")) }
    }

    it("shows each part to whoever its permission is for", async () => {
        expect(await tab({ id: "s1", role: "SUPER_ADMIN" }, false)).toEqual({ switch: true, server: true, messages: true })
        expect(await tab(person("tax.manage_server", "client_messages.manage"), true)).toEqual({ switch: false, server: true, messages: true })
        expect(await tab(person("tax.manage_server", "client_messages.manage"), false)).toEqual({ switch: false, server: false, messages: true })
        expect(await tab(person("tax.manage_server"), true)).toEqual({ switch: false, server: true, messages: false })
        expect(await tab(person("client_messages.manage"), true)).toEqual({ switch: false, server: false, messages: true })
    })
})
