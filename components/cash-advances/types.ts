import type { EntryKind } from '@/lib/cash-advances'

/** A person on the Cash advances tab (CLIENTS_PLAN.md §7.5). */
export type AdvanceHolder = {
    id: string
    name: string
    /** In Arabic, or none: named in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m). */
    nameAr?: string | null
    /** Not suspended, deleted or gone: an advance may be given. */
    atWork: boolean
    balance: number
    running: number
    /** What of the balance is for a task or a client (CLIENTS_PLAN.md §7.9). */
    earmarked: number
    awaiting: number
    lastDate: string | null
}

/** One movement of a person's advance (§7.4). */
export type AdvanceEntry = {
    id: string
    kind: EntryKind
    /** Signed, as the balance takes it. */
    amount: number
    date: string
    note: string | null
    photoUrl: string | null
    confirmedAt: string | null
    recordedByName: string | null
    /** Their name in Arabic now, for an Arabic page. */
    recordedByNameAr?: string | null
    createdAt: string
    /** A Spent one's task, while it's there (§7.4). */
    task: { id: string; title: string } | null
    /** A Spent one's expense, paid back from custody (LATER_CHANGES_PLAN.md §7.25, 25b-1). */
    expense?: { id: string; purpose: string } | null
    /** What the money is for, while it's there (§7.9). */
    forTask: { id: string; title: string } | null
    forClient: AdvanceClient | null
    /** Taken from a task or a client since deleted: a Moved one (§7.9). */
    partGone: boolean
    /** Passed on with a transfer: who it went to, or came from (§7.9, 7h). */
    counterpartName: string | null
    /** The Arabic names of whoever those two are, where they're one of the company's people. */
    counterpartNameAr?: string | null
    fundingSourceAr?: string | null
    fundingSource?: string | null
    transferTitle?: string | null
    fundingReversedAt?: string | null
}

/** What a person holds for one task or one client (§7.9). */
export type HeldFor = { forTask: { id: string; title: string } | null; forClient: AdvanceClient | null; amount: number }

/** A client money is for, in English and in Arabic once it has one (LATER_CHANGES_PLAN.md §3.1, 8m). */
export type AdvanceClient = { id: string; name: string; nameAr?: string | null }

/** What the company owes someone for their costs, as Mark all as paid would pay it (§7.3). */
export type Owed = { count: number; amount: number; digest: string }

/** Whose advance a dialog records on, named in the page's language, and what they hold. */
export type AdvancePerson = { id: string; name: string; balance: number; running?: number }
