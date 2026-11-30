import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h, Fragment, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"

/**
 * Add cost's who it's for (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5,
 * Expenses): whoever holds Pay expenses picks Myself or Someone else; the
 * Super Admin, who is no one's person, adds for someone of the company only
 * (Codex on PR 460), so the dialog asks whom and never offers Myself.
 */

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/components/DatePickerSingle", () => ({ default: () => null }))
// The dialog draws into a portal, which renders nothing on the server: its contents, here, in place.
vi.mock("@/components/ui", async importOriginal => {
    const ui = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => h(Fragment, null, children, actions)
    return { ...ui, Dialog }
})

let ExpenseDialog: (p: Record<string, unknown>) => ReactElement
beforeAll(async () => { ExpenseDialog = (await import("@/components/expenses/ExpenseDialog")).default as never })

const props = (over: Record<string, unknown>) => ({
    open: true, editing: null, rule: { receiptsAsked: false, receiptFrom: 0 }, today: "2026-11-29",
    people: [{ id: "a1", name: "Amal One" }, { id: "e1", name: "Ehab One" }],
    viewer: { id: "a1", name: "Amal One" }, onClose: () => {}, onSaved: () => {}, ...over,
})

describe("Add cost, who it's for", () => {
    it("offers Myself and Someone else to whoever pays expenses", () => {
        const html = renderToStaticMarkup(h(ExpenseDialog, props({})))
        expect(html).toContain(en.expenses_for_me)
        expect(html).toContain(en.expenses_for_other)
        expect(html).not.toContain(en.expenses_person_choose)
    })

    it("asks the Super Admin whom, and never offers Myself", () => {
        const html = renderToStaticMarkup(h(ExpenseDialog, props({ viewer: { id: "s1", name: "Sara Super" }, forSomeoneOnly: true })))
        expect(html).not.toContain(en.expenses_for_me)
        expect(html).toContain(en.expenses_person_choose)
        expect(html).toContain("Ehab One")
    })
})
