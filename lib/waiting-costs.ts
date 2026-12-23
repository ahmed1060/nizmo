import { canCompanyWide, type Actor } from "@/lib/permissions/can"

/**
 * Delete someone else's expense, client expense or recurring fee while it
 * waits for approval, a permission of its own for the whole company
 * (LATER_CHANGES_PLAN.md §7.66). Whoever added an expense, or recorded a
 * client expense, deletes it before approval without it. Once it's decided,
 * nobody deletes it.
 */
export function mayDeleteWaitingCosts(actor: Actor) {
    return canCompanyWide(actor, "costs.delete_waiting")
}
