import { beforeAll, describe, it, expect, vi } from "vitest"
import { createElement as h, Fragment, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { en } from "./translations/en"
import type { ExpenseRow } from "./expenses"

/**
 * Review shows an expense's cost name and, when it has them, its details
 * (the owner's choice on PR 460; DESIGN.md §5.5, Expenses), so whoever
 * approves it reads what the money was for before deciding.
 */

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ locale: "en", t: (key: string) => en[key as keyof typeof en] ?? key }) }))
vi.mock("@/context/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }))
vi.mock("@/components/ui", async importOriginal => {
    const ui = await importOriginal<typeof import("@/components/ui")>()
    const Dialog = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => h(Fragment, null, children, actions)
    return { ...ui, Dialog }
})

let ReviewDialog: (p: Record<string, unknown>) => ReactElement
beforeAll(async () => { ReviewDialog = (await import("@/components/expenses/ReviewDialog")).default as never })

const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
    id: "x", userId: "e1", personName: "Ehab One", addedById: "e1", addedByName: "Ehab One", amount: "95.00", spentOn: "2026-11-29",
    purpose: "Taxi", nameEntryId: "ln-taxi", details: null, receiptUrl: null, status: "WAITING", createdAt: "2026-11-29T10:00:00.000Z", updatedAt: "2026-11-29T10:00:00.000Z",
    decidedAt: null, decidedByName: null, rejectionReason: null, mayChange: false, mayDelete: false, mayDecide: true, mayPay: false, payWay: null, fromCustody: null, paidAt: null, paidOn: null, paidByName: null, payslip: null, ...over,
})
const draw = (expense: ExpenseRow) => renderToStaticMarkup(h(ReviewDialog, { expense, viewerId: "a1", onClose: () => {}, onDecided: () => {} }))

describe("Review", () => {
    it("shows the details under their own label", () => {
        const html = draw(row({ details: "to the client's office in Maadi" }))
        expect(html).toContain(en.expenses_details_label)
        expect(html).toContain("<bdi>to the client&#x27;s office in Maadi</bdi>")
    })

    it("has no Details row when there are none", () => {
        expect(draw(row({}))).not.toContain(`>${en.expenses_details_label}<`)
    })
})
