import type { CostsTab } from "@/components/charges/CostsTabs"

/** What the Costs page's tabs depend on: what this person may see there. */
export type CostsSeen = { pays: boolean; seesCharges: boolean; seesAdvances: boolean; seesExpenses: boolean; addsOwn: boolean; seesClientExpenses?: boolean; deletesWaiting?: boolean }

/**
 * The Costs page's tabs, and the one open (CLIENTS_PLAN.md §6.4, §7.5;
 * LATER_CHANGES_PLAN.md §7.25): Employee costs, Charged to clients, Custody
 * and Expenses, those this person sees. Whoever adds their own expenses and
 * sees none of them has My costs as the whole page, `"mine-only"`; whoever
 * also sees another tab but not Expenses has My costs as a tab of its own,
 * last, and the Expenses link an expense's notification follows opens it
 * (Codex on PR 460). Whoever may only delete others' before approval (§7.66)
 * has Expenses, with what waits in it, and keeps My costs beside it. Null for
 * whoever sees none of it.
 */
export function costsPageTabs(seen: CostsSeen, requested: string | undefined): { shown: CostsTab[]; tab: CostsTab } | "mine-only" | null {
    const others: CostsTab[] = [
        ...(seen.pays ? ["employee" as const] : []),
        ...(seen.seesCharges ? ["charges" as const] : []),
        ...(seen.seesAdvances ? ["advances" as const] : []),
        ...(seen.seesExpenses || seen.deletesWaiting ? ["expenses" as const] : []),
        ...(seen.seesClientExpenses || seen.deletesWaiting ? ["client-expenses" as const] : []),
    ]
    const mine = seen.addsOwn && !seen.seesExpenses
    if (!others.length) return mine ? "mine-only" : null
    const shown: CostsTab[] = [...others, ...(mine ? ["mine" as const] : [])]
    const asked = requested === "expenses" && mine && !shown.includes("expenses") ? "mine" : requested
    const tab = shown.find(x => x !== "employee" && x === asked) ?? shown[0]
    return { shown, tab }
}
