import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * A cost name's uses on Saved lists, by the owner's choice on PR 460
 * (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.6): the total, then its task
 * costs and its expenses in brackets, each only when there's one. A task
 * title, used only by tasks, keeps its "N times".
 */

const state = { locale: "en" as "en" | "ar", kind: "COST_NAME", rows: [] as Record<string, unknown>[] }
const words = () => (state.locale === "ar" ? ar : en) as Record<string, string>

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: state.locale, t: (key: string) => words()[key] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: null }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => false }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("swr", () => ({
    default: (key: [string, string] | null) => ({
        data: key ? { scope: key[1], url: key[0], body: { data: state.rows } } : undefined,
        error: undefined, isLoading: false, isValidating: false, mutate: async () => {},
    }),
}))

let SavedLists: (p: { adding: boolean; onAddingChange: () => void }) => ReactElement
beforeAll(async () => { SavedLists = (await import("@/components/lists/SavedLists")).default as never })

const name = (id: string, uses: number, split?: { costs: number; expenses: number }) => ({ id, name: id, archived: false, uses, ...(split ? { split } : {}) })
const draw = () => renderToStaticMarkup(h(SavedLists, { adding: false, onAddingChange: () => {} }))
// Each name is drawn twice, as the table's row and the phone's card, one shown.
const count = (html: string, text: string) => html.split(text).length - 1

describe("a cost name's uses", () => {
    it("shows the total, then the task costs and the expenses in brackets", () => {
        state.locale = "en"
        state.rows = [name("Taxi", 27, { costs: 19, expenses: 8 })]
        expect(count(draw(), `27 <span class="ui-hint">(19 task costs, 8 expenses)</span>`)).toBe(2)
    })

    it("names only what there is", () => {
        state.locale = "en"
        state.rows = [name("Stamps", 12, { costs: 12, expenses: 0 }), name("Paper", 5, { costs: 0, expenses: 5 }), name("Bus", 3, { costs: 1, expenses: 2 })]
        const html = draw()
        expect(count(html, `12 <span class="ui-hint">(12 task costs)</span>`)).toBe(2)
        expect(count(html, `5 <span class="ui-hint">(5 expenses)</span>`)).toBe(2)
        expect(count(html, `3 <span class="ui-hint">(1 task cost, 2 expenses)</span>`)).toBe(2)
    })

    it("says 0 times for one not used yet, with no brackets", () => {
        state.locale = "en"
        state.rows = [name("New", 0, { costs: 0, expenses: 0 })]
        const html = draw()
        expect(count(html, "0 times")).toBe(2)
        expect(html).not.toContain("ui-hint\">(")
    })

    it("is in Arabic digits and words in Arabic", () => {
        state.locale = "ar"
        state.rows = [name("تاكسي", 27, { costs: 19, expenses: 8 })]
        expect(count(draw(), `٢٧ <span class="ui-hint">(١٩ تكلفة مهام، ٨ مصروفات)</span>`)).toBe(2)
    })
})

describe("a task title's uses", () => {
    it("stays N times, with no split", () => {
        state.locale = "en"
        state.rows = [name("Monthly return", 4)]
        const html = draw()
        expect(count(html, "4 times")).toBe(2)
        expect(html).not.toContain("ui-hint\">(")
    })
})
