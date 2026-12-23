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
    /** Added by a recurring fee (LATER_CHANGES_PLAN.md §7.61): no expense, the fee charged, added by the system. */
    fromSchedule: boolean
    amount: string
    fee: string
    spentOn: string
    approvedAt: string | null
    issuedAt: string | null
    collectedAt: string | null
    updatedAt: string
    /** The newest correction, shown under the row to whoever may see its history (canvas KwRyaaZ6ZfZ7yeWRRX5TAf). */
    lastCorrection: ClientExpenseCorrection["details"] | null
    /** The issued statement it's on, numbered among the client's, for whoever may open statements. */
    statement: { id: string; number: number } | null
    mayEdit: boolean
    mayApprove: boolean
    /** Whoever recorded it, and whoever may delete others' before approval, while it's pending (§7.66). */
    mayDelete: boolean
    mayCorrect: boolean
    mayCollect: boolean
    maySeeHistory: boolean
}

/** The status filter on the Client expenses tab, as the approved mockup draws it. */
export const CLIENT_EXPENSE_STATUSES = ["pending", "posted", "issued"] as const
export type ClientExpenseStatus = typeof CLIENT_EXPENSE_STATUSES[number]

export function clientExpenseStatusOf(value: string | null | undefined): ClientExpenseStatus | undefined {
    return (CLIENT_EXPENSE_STATUSES as readonly string[]).includes(value ?? "") ? value as ClientExpenseStatus : undefined
}

/** A total above the list: what is charged to clients (expense and fee) and how many. */
export type ClientExpenseTotal = { amount: string; count: number }

export type ClientExpenseList = {
    rows: ClientExpenseRow[]
    /** Pending approval, posted but not on a statement yet, and on statements issued this year. */
    totals: { pending: ClientExpenseTotal; posted: ClientExpenseTotal; issuedThisYear: ClientExpenseTotal }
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
