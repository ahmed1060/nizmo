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
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("@/lib/useCan", () => ({ useCan: () => ({ can: () => true }) }))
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

describe("Add cost's cost name and details (the owner's choice on PR 460)", () => {
    it("asks for a cost name from the saved list, as a task cost's, and optional details", () => {
        const html = renderToStaticMarkup(h(ExpenseDialog, props({})))
        expect(html).toContain(en.expenses_purpose)
        expect(html).toContain(en.expenses_name_hint.replace(/'/g, "&#x27;"))
        expect(html).toContain(en.expenses_details)
        expect(html).toContain('role="combobox"')
    })

    it("says the name is one of the list's where the company keeps cost names to it", () => {
        const html = renderToStaticMarkup(h(ExpenseDialog, props({ namesFromList: true })))
        expect(html).toContain(en.expenses_name_hint_list.replace(/'/g, "&#x27;"))
        expect(html).toContain(en.cost_name_from_list_placeholder)
    })

    it("changing one, shows its name and details as they are", () => {
        const editing = {
            id: "x", userId: "a1", personName: "Amal One", addedById: "a1", addedByName: "Amal One", amount: "90.00", spentOn: "2026-11-28",
            purpose: "Taxi", nameEntryId: "ln-taxi", details: "to the bank", receiptUrl: null, status: "WAITING", createdAt: "2026-11-28T10:00:00.000Z",
            updatedAt: "2026-11-28T10:00:00.000Z", decidedAt: null, decidedByName: null, rejectionReason: null, mayChange: true, mayDelete: true, mayDecide: false,
        }
        const html = renderToStaticMarkup(h(ExpenseDialog, props({ editing })))
        expect(html).toContain('value="Taxi"')
        expect(html).toContain(">to the bank</textarea>")
    })
})
