import type { ClientName } from "@/lib/client-list"
import type { ReceiptRule } from "@/lib/expenses"
import type { PersonNames } from "@/lib/names"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"

/** Record client expenses, a permission of its own (LATER_CHANGES_PLAN.md §7.46). */
export function mayRecordClientExpenses(actor: Actor) {
    return canCompanyWide(actor, "client_expenses.record")
}

/** Approve and correct them, a permission of its own (§7.46). */
export function mayApproveClientExpenses(actor: Actor) {
    return canCompanyWide(actor, "client_expenses.approve")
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
