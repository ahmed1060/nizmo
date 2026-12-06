import { can, type Actor } from "@/lib/permissions/can"

const EDITABLE = new Set(["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "REJECTED"])

export function obligationDetailsEditable(status: string): boolean {
    return EDITABLE.has(status)
}

export function canEditObligationDetails(actor: Actor, obligation: {
    companyId: string | null
    assignees: readonly { id: string; teamLeaderId: string | null }[]
}): boolean {
    const { companyId } = obligation
    if (can(actor, "obligations.edit_details", { companyId })) return true
    return obligation.assignees.some(({ id, teamLeaderId }) =>
        can(actor, "obligations.edit_details", { companyId, userId: id, teamLeaderId }))
}
