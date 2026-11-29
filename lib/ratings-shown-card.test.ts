import { describe, it, expect, vi } from "vitest"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { en } from "./translations/en"

/**
 * What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6;
 * DESIGN.md §5.5): a choice of two on Company settings' General tab, saved
 * with the tab's own Save, and shown without it to whoever may only look.
 */

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => (en as Record<string, string>)[key] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/lib/useUnsavedChanges", () => ({ useReportUnsaved: () => {} }))

async function render(detailsShown: boolean, readOnly = false) {
    const { default: RatingsShownCard } = await import("@/components/RatingsShownCard")
    return renderToStaticMarkup(h(RatingsShownCard, { companyId: "c1", detailsShown, readOnly, onSaved: () => {} }))
}
/** The radio button with this label, as the markup has it. */
const radio = (html: string, value: string) => html.match(new RegExp(`<input[^>]*value="${value}"[^>]*>`))?.[0] ?? ""

describe("what people see of their own ratings", () => {
    it("asks it as a choice of two, the one saved picked", async () => {
        const html = await render(true)
        expect(html).toContain(en.settings_ratings_title)
        expect(html).toContain(en.settings_ratings_question)
        expect(html).toContain(en.settings_ratings_all)
        expect(html).toContain(en.settings_ratings_points)
        expect(radio(html, "all")).toContain("checked")
        expect(radio(html, "points")).not.toContain("checked")
        expect(radio(await render(false), "points")).toContain("checked")
    })

    it("has Save, waiting for a change, for whoever may change it, and neither for whoever may only look", async () => {
        const html = await render(true)
        expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Save/)
        const looking = await render(true, true)
        expect(looking).not.toContain('type="submit"')
        expect(radio(looking, "all")).toContain("disabled")
        expect(radio(looking, "points")).toContain("disabled")
    })

    it("saves it on the General tab, as what it is", () => {
        const source = readFileSync("components/RatingsShownCard.tsx", "utf8")
        expect(source).toContain("body: JSON.stringify({ companyId, tab: 'general', ratingDetailsShown: value === 'all' })")
        expect(source).toContain("onSaved({ ratingDetailsShown: value === 'all' })")
        expect(readFileSync("components/CompanySettingsTabs.tsx", "utf8")).toContain("<RatingsShownCard")
    })
})
