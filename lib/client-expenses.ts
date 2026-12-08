import type { ClientName } from "@/lib/client-list"
import type { ReceiptRule } from "@/lib/expenses"
import type { PersonNames } from "@/lib/names"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"

/** Record expenses for clients the employee already has company-wide access to. */
export function mayRecordClientExpenses(actor: Actor) {
    return can(actor, "charges.set")
        || (can(actor, "expenses.add_own") && canCompanyWide(actor, "clients.view"))
}

export function mayApproveClientExpenses(actor: Actor) {
    return canCompanyWide(actor, "expenses.approve") && canCompanyWide(actor, "charges.view")
}

export type ClientExpenseRow = {
    id: string
    purpose: string
    details: string | null
    nameEntryId: string | null
    receiptUrl: string | null
    client: ClientName & { id: string }
    recordedBy: PersonNames | null
    amount: string
    fee: string
    spentOn: string
    approvedAt: string | null
    issuedAt: string | null
    collectedAt: string | null
    updatedAt: string
    mayEdit: boolean
    mayApprove: boolean
    mayCorrect: boolean
    mayCollect: boolean
    maySeeHistory: boolean
}

export type ClientExpenseList = {
    rows: ClientExpenseRow[]
    clients: (ClientName & { id: string })[]
    pages: number
    records: boolean
    namesFromList: boolean
    rule: ReceiptRule
}

export type ClientExpenseCorrection = {
    id: string
    createdAt: string
    reviewer: PersonNames | null
    details: { previousAmount: string; previousFee: string; amount: string; fee: string; reason: string }
}
