/** A charge as the Charged to clients tab lists it (CLIENTS_PLAN.md §6.4; /api/charges). */
export type ChargeRow = {
    id: string
    amount: number
    serviceFee: number
    description: string | null
    /** Who paid it, as they were named then, and the Arabic name they have now. */
    authorName: string | null
    authorNameAr?: string | null
    receiptUrl: string | null
    notCharged: boolean
    collectedAt: string | null
    createdAt: string
    /** The client in English, and in Arabic once it has one, named in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m). */
    task: { id: string; title: string; client: { id: string; name: string; nameAr?: string | null } | null }
}
