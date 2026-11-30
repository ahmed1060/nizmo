import { describe, it, expect } from "vitest"
import { costsPageTabs, type CostsSeen } from "./costs-page-tabs"

/**
 * The Costs page's tabs (LATER_CHANGES_PLAN.md §7.25): My costs for whoever
 * adds their own expenses, as the whole page or, beside other Costs tabs
 * they see, as a tab of its own; and an expense's notification, which links
 * to the Expenses tab, opening My costs for whoever has no Expenses tab
 * (Codex on PR 460).
 */

const none: CostsSeen = { pays: false, seesCharges: false, seesAdvances: false, seesExpenses: false, addsOwn: false }

describe("the Costs page's tabs", () => {
    it("is My costs alone for whoever only adds their own, and nothing for whoever sees none of it", () => {
        expect(costsPageTabs({ ...none, addsOwn: true }, "expenses")).toBe("mine-only")
        expect(costsPageTabs(none, undefined)).toBeNull()
    })

    it("has My costs as a tab of its own, last, beside another tab, and an expense's link opens it", () => {
        const seen = { ...none, seesCharges: true, addsOwn: true }
        expect(costsPageTabs(seen, undefined)).toEqual({ shown: ["charges", "mine"], tab: "charges" })
        expect(costsPageTabs(seen, "expenses")).toEqual({ shown: ["charges", "mine"], tab: "mine" })
        expect(costsPageTabs(seen, "mine")).toEqual({ shown: ["charges", "mine"], tab: "mine" })
        expect(costsPageTabs({ ...none, seesAdvances: true, pays: true, addsOwn: true }, "expenses")).toEqual({ shown: ["employee", "advances", "mine"], tab: "mine" })
    })

    it("has no My costs tab for whoever has the Expenses tab, where their own are", () => {
        const seen = { ...none, seesCharges: true, seesExpenses: true, addsOwn: true }
        expect(costsPageTabs(seen, "expenses")).toEqual({ shown: ["charges", "expenses"], tab: "expenses" })
        expect(costsPageTabs(seen, "mine")).toEqual({ shown: ["charges", "expenses"], tab: "charges" })
    })

    it("has no My costs tab for whoever doesn't add their own", () => {
        expect(costsPageTabs({ ...none, seesCharges: true }, "expenses")).toEqual({ shown: ["charges"], tab: "charges" })
    })
})
