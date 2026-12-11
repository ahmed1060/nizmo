import { beforeEach, describe, it, expect, vi } from "vitest"
import type { ReactElement } from "react"

/**
 * My costs on the Costs page (LATER_CHANGES_PLAN.md §7.25): whoever adds their
 * own expenses and also sees Charged to clients, Custody or Employee costs,
 * but neither approves nor pays expenses, had no My costs at all, and an
 * expense's notification, which opens the Expenses tab, opened another tab.
 * They now have My costs as a tab of its own, last, and the notification
 * opens it (Codex on PR 460).
 */

const state = { held: new Set<string>() }

vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "u1", role: "EMPLOYEE", companyId: "c1" } }) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) } }))
vi.mock("@/lib/permissions/can", () => ({ can: (_user: unknown, permission: string) => state.held.has(permission), canCompanyWide: (_user: unknown, permission: string) => state.held.has(permission) }))
vi.mock("@/lib/services/cash-advance.service", () => ({ CashAdvanceService: { usedBy: async () => true } }))
vi.mock("@/lib/services/expense.service", () => ({ ExpenseService: { waitingCount: async () => 0 } }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/app/(dashboard)/dashboard/costs/CostsClient", () => ({ default: function CostsClient() { return null } }))
vi.mock("@/components/charges/ChargesTab", () => ({ default: function ChargesTab() { return null } }))
vi.mock("@/components/cash-advances/CashAdvancesTab", () => ({ default: function CashAdvancesTab() { return null } }))
vi.mock("@/components/expenses/ExpensesTab", () => ({ default: function ExpensesTab() { return null } }))
vi.mock("@/components/expenses/MyCosts", () => ({ default: function MyCosts() { return null } }))

async function open(tab?: string): Promise<{ shows: string; tabs?: string[] } | string> {
    const { default: CostsPage } = await import("@/app/(dashboard)/dashboard/costs/page")
    try {
        const page = await CostsPage({ searchParams: Promise.resolve(tab ? { tab } : {}) }) as ReactElement<{ tabs?: string[] }>
        return { shows: (page.type as { name: string }).name, tabs: page.props.tabs }
    } catch (e) {
        return (e as Error).message
    }
}

beforeEach(() => { state.held = new Set() })

describe("My costs on the Costs page", () => {
    it("is a tab of its own, last, for whoever adds their own and sees another tab, and an expense's link opens it", async () => {
        state.held = new Set(["charges.view", "expenses.add_own"])
        expect(await open("expenses")).toEqual({ shows: "MyCosts", tabs: ["charges", "client-expenses", "mine"] })
        expect(await open("mine")).toEqual({ shows: "MyCosts", tabs: ["charges", "client-expenses", "mine"] })
        expect(await open()).toEqual({ shows: "ChargesTab", tabs: ["charges", "client-expenses", "mine"] })
    })

    it("is the whole page for whoever only adds their own", async () => {
        state.held = new Set(["expenses.add_own"])
        expect(await open("expenses")).toEqual({ shows: "MyCosts", tabs: undefined })
    })

    it("is the Expenses tab for whoever approves expenses, and nowhere for whoever sees none of it", async () => {
        state.held = new Set(["charges.view", "expenses.add_own", "expenses.approve"])
        expect(await open("expenses")).toEqual({ shows: "ExpensesTab", tabs: ["charges", "expenses", "client-expenses"] })
        state.held = new Set()
        expect(await open("expenses")).toBe("REDIRECT /dashboard")
    })
})
