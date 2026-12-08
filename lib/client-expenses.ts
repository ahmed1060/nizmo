import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"

/** Record expenses for clients the employee already has company-wide access to. */
export function mayRecordClientExpenses(actor: Actor) {
    return can(actor, "charges.set")
        || (can(actor, "expenses.add_own") && canCompanyWide(actor, "clients.view"))
}

export function mayApproveClientExpenses(actor: Actor) {
    return canCompanyWide(actor, "expenses.approve") && canCompanyWide(actor, "charges.view")
}
