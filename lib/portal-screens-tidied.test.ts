import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"
import { rangeIn } from "@/lib/calendar-text"
import { countOf } from "@/lib/plural"
import { statementPeriodLabel, type IssuedStatementRow } from "@/lib/client-statement"
import type { PortalDocumentSection } from "@/lib/portal-document"

// The client portal's screens tidied (LATER_CHANGES_PLAN.md log, 2026-12-22).
const page = { locale: "ar" as "en" | "ar" }
const words = (locale: "en" | "ar") => (key: string) => (locale === "ar" ? ar : en)[key as keyof typeof en] ?? key
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: page.locale, t: words(page.locale) }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {}, refresh() {} }) }))
vi.mock("@/components/security/MfaSection", () => ({ TwoFactorCard: () => null, TrustedDevices: () => null }))
vi.mock("@/components/portal/ContactWhatsApp", () => ({ ContactWhatsApp: () => null }))

const MESSAGES = { contact: { en: "", ar: "" }, claim: { en: "", ar: "" } } as never
const CLIENT = { client: "Nile Trading", clientAr: "النيل للتجارة" }
const section = (records: number): PortalDocumentSection => ({
    id: "s1", title: "Licences",
    records: Array.from({ length: records }, (_, i) => ({
        id: `r${i}`, content: "Trade licence", expires: null, expiry: null, awaitingIssue: false, files: [{ href: "/f", name: "a.pdf" }],
    })),
}) as never
const documents = async (sections: PortalDocumentSection[], clientAr: string | null = CLIENT.clientAr) => {
    const { PortalDocuments } = await import("@/components/portal/PortalDocuments")
    return renderToStaticMarkup(h(PortalDocuments, { sections, client: CLIENT.client, clientAr, person: "Mona", accountant: null, messages: MESSAGES }))
}

beforeEach(() => { page.locale = "ar" })

describe("the client's name in the client's area", () => {
    it("is its Arabic one on an Arabic page, and its English one otherwise", async () => {
        expect(await documents([])).toContain("النيل للتجارة")
        expect(await documents([], null)).toContain("Nile Trading")
        page.locale = "en"
        expect(await documents([])).toContain("Nile Trading")
    })
})

describe("the client's documents", () => {
    it("keep a title on the page's own side, whatever language it's in", async () => {
        const html = await documents([section(1)])
        expect(html).toContain('<div class="ui-item-title ui-prose"><bdi>Trade licence</bdi></div>')
        expect(html).not.toContain('dir="auto"')
        expect(readFileSync("components/records/SectionsCard.tsx", "utf8")).toContain('<span className="ui-item-title"><bdi>{s.title}</bdi></span>')
    })

    it("say a section has no records yet, with no empty list", async () => {
        const html = await documents([section(0)])
        expect(html).toContain(ar.records_none)
        expect(html).not.toContain("<ul")
    })
})

describe("a range of days", () => {
    const row = { period: { from: "2026-10-01", to: "2026-11-30" } } as IssuedStatementRow

    it("has plain spaces only, so the server and the browser draw the same", () => {
        const thin = { formatRange: () => "1\u2009–\u200930\u202fNov" } as unknown as Intl.DateTimeFormat
        expect(rangeIn(thin, new Date(), new Date())).toBe("1 – 30 Nov")
        for (const locale of ["en", "ar"]) expect(statementPeriodLabel(row, locale)).not.toMatch(/[\u2009\u202f\u00a0]/)
        // Every range the app writes goes through it.
        for (const file of ["lib/client-statement.ts", "components/charges/ClientStatement.tsx", "components/expenses/ExpenseStatementSheet.tsx"]) {
            expect(readFileSync(file, "utf8"), file).not.toContain(".formatRange(")
        }
    })

    it("names its months, as the statements' other dates do", () => {
        expect(statementPeriodLabel(row, "ar")).toContain("نوفمبر")
        expect(statementPeriodLabel(row, "en")).toContain("Nov 2026")
    })
})

describe("a count of statements", () => {
    it("has its word, in either language", () => {
        expect(countOf(words("ar"), "ar", 1, "statements")).toBe("كشف واحد")
        expect(countOf(words("ar"), "ar", 3, "statements")).toBe("٣ كشوف")
        expect(countOf(words("ar"), "ar", 11, "statements")).toBe("١١ كشفًا")
        expect(countOf(words("en"), "en", 1, "statements")).toBe("1 statement")
        expect(countOf(words("en"), "en", 3, "statements")).toBe("3 statements")
    })
})

describe("the code's boxes", () => {
    it("aren't framed as a code to copy is, and stand under their label's start", () => {
        const css = readFileSync("components/ui/ui.css", "utf8")
        expect(css.match(/^\.ui-code \{/gm)).toHaveLength(1)
        expect(css).toMatch(/\.ui-code-row \{[^}]*align-self: flex-start;/)
        expect(readFileSync("components/ui/CodeBoxes.tsx", "utf8")).toContain('className="ui-code-entry"')
    })
})

describe("the security page", () => {
    const security = async (enabled: boolean, required: boolean) => {
        const { PortalSecurity } = await import("@/components/portal/PortalSecurity")
        return renderToStaticMarkup(h(PortalSecurity, { enabled, required, person: "Mona Fouad", ...CLIENT }))
    }

    it("says whose it is, with a way back", async () => {
        const html = await security(false, false)
        expect(html).toContain("النيل للتجارة")
        expect(html).toContain("Mona Fouad")
        expect(html).toContain('href="/portal"')
    })

    it("has no way back while two-factor must be set up first", async () => {
        const html = await security(false, true)
        expect(html).not.toContain('href="/portal"')
        expect(html).toContain(ar.portal_security_setup_required)
    })
})
