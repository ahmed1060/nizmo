import { cents } from "@/lib/task-costs"
import type { Locale, TranslationKey } from "@/lib/translations"
import { nameIn, namedInOrder } from "@/lib/names"

/**
 * Cash advances (CLIENTS_PLAN.md §7), as the Cash advances tab, My cash
 * advance and the server all take them.
 */

/** The entries a person records (§7.3, §7.4). Spent ones come with costs, in 7b. */
export const RECORDED_KINDS = ["GIVEN", "RETURNED", "CORRECTION", "SETTLED"] as const
export type RecordedKind = typeof RECORDED_KINDS[number]
export type EntryKind = RecordedKind | "SPENT" | "DEBT" | "MOVED" | "TRANSFERRED"

/**
 * What an entry's money is for (§7.9): one task or one client, or neither,
 * the running balance.
 */
export type AdvanceFor = { taskId: string | null; clientId: string | null }

/**
 * What an advance is for, as sent: a task, a client, or neither. Null for
 * what can't be: both at once, or one that isn't an id.
 */
export function forOf(input: { forTaskId?: unknown; forClientId?: unknown }): AdvanceFor | null {
    const id = (raw: unknown): string | null | undefined =>
        raw === undefined || raw === null || raw === "" ? null : typeof raw === "string" && raw.length <= 64 ? raw : undefined
    const taskId = id(input.forTaskId)
    const clientId = id(input.forClientId)
    if (taskId === undefined || clientId === undefined || (taskId && clientId)) return null
    return { taskId, clientId }
}

/** What a person holds for one task or one client (§7.9), as their advance's page reads it. */
export type HeldPart = { forTask: { id: string; title: string } | null; forClient: { id: string; name: string } | null; amount: number }

/** A part of a person's advance, as the From field picks it: "" for the running balance (§7.9). */
export function heldPartKey(part: { forTask: { id: string } | null; forClient: { id: string } | null }): string {
    return part.forTask ? `task:${part.forTask.id}` : part.forClient ? `client:${part.forClient.id}` : ''
}

/**
 * The parts a return or a correction can be on, as Record return's and
 * Correction's From field lists them (§7.9): what's held for each task and
 * client, and the one picked, holding nothing now, if it has gone since.
 * The window is drawn again while it's open (REALTIME_PLAN.md, part 4a), and
 * a part spent or moved elsewhere leaves what's held: the amount typed would
 * otherwise be saved against the running balance instead. Kept, holding
 * nothing, it's refused as more than they hold until another is picked
 * (found by Codex on PR 252).
 */
export function partsToPick<P extends HeldPart>(held: readonly P[], from: string, picked: P | null): P[] {
    if (!from || !picked || heldPartKey(picked) !== from || held.some(part => heldPartKey(part) === from)) return [...held]
    return [...held, { ...picked, amount: 0 }]
}

/** One part of an advance a cost here is paid from, in the order it pays (§7.9). */
export type PaysFrom = { kind: "task"; amount: number } | { kind: "client"; name: string; amount: number } | { kind: "running"; amount: number }

/**
 * What pays a cost added on a task, as Add cost says it (§7.9): what's held
 * for the task, then for its client, then the running balance, each that
 * holds anything. Money for any other task or client never does.
 */
export function paysFirst(held: readonly HeldPart[], running: number, on: { taskId: string; clientId: string | null }): PaysFrom[] {
    const task = held.find(h => h.forTask?.id === on.taskId)
    const client = on.clientId ? held.find(h => h.forClient?.id === on.clientId) : undefined
    const parts: PaysFrom[] = [
        { kind: "task", amount: task?.amount ?? 0 },
        { kind: "client", name: client?.forClient?.name ?? "", amount: client?.amount ?? 0 },
        { kind: "running", amount: running },
    ]
    return parts.filter(p => p.amount > 0)
}

/** The most one entry moves, as for a service fee (§7.8). */
export const CASH_ADVANCE_MAX = 1_000_000

/** The longest note an entry keeps. */
export const CASH_ADVANCE_NOTE_MAX = 500

/** The upload route's folder for photos of signed hand-overs (§7.3). */
export const HANDOVER_FOLDER = "cash-advances"
export const HANDOVER_ACCEPT = ".jpg,.jpeg,.png,.gif,.webp,.pdf"

/** Whether a company uses cash advances: the Super Admin allowed them, and its Admin hasn't switched them off (§7.6). */
/**
 * What custody being given is for (LATER_CHANGES_PLAN.md §7.42): what was
 * picked while the company has custody for a task or a client on, and
 * running custody otherwise, so a pick made before it went off isn't sent
 * (Codex on PR 523).
 */
export function purposeFor<K extends string>(on: boolean | undefined, picked: K | "any"): K | "any" {
    return on ? picked : "any"
}

export function cashAdvancesInUse(company: { cashAdvancesAllowed: boolean; cashAdvancesOn: boolean } | null | undefined): boolean {
    return !!company?.cashAdvancesAllowed && !!company.cashAdvancesOn
}

/**
 * An entry's amount as stored, signed (§7.4), from what was typed: an amount
 * given adds to the balance, one returned takes from it, and a correction
 * says which. Null for what can't be one: nothing, below a piastre, or over
 * the most an entry moves.
 */
export function signedAmount(kind: RecordedKind, raw: unknown): number | null {
    const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw
    if (typeof value !== "number" || !Number.isFinite(value)) return null
    const amount = cents(value)
    if (amount === 0 || Math.abs(amount) > CASH_ADVANCE_MAX) return null
    if (kind === "CORRECTION") return amount
    if (amount < 0) return null
    return kind === "RETURNED" ? -amount : amount
}

/** The balance after an entry, or null if it would go below zero (§7.4). */
export function balanceAfter(balance: number, amount: number): number | null {
    const next = cents(balance + amount)
    return next < 0 ? null : next
}

/**
 * Whether money added to a balance can be taken back from it. Only what they
 * were left holding has to be there still: the part that went to what the
 * company already owed them, their balance being below zero as it was added,
 * was never theirs to hold, and taking it back only has it owed again
 * (LATER_CHANGES_PLAN.md §7.51).
 */
export function canTakeBack(balance: number, amount: number, owedBefore = 0): boolean {
    const kept = cents(amount - owedBefore)
    return kept <= 0 || balance >= kept
}

/**
 * What the company owed someone as they were given custody, from what its
 * audit entry kept under the hold on their balance: their running balance
 * before it, where that was below zero. An entry from before that was kept
 * has only all they held after it, for tasks and clients too, which never
 * says more was owed than was.
 */
export function owedAsGiven(details: Record<string, unknown>): number {
    const { runningBefore, balance, amount } = details
    const before = typeof runningBefore === "number" ? runningBefore
        : typeof balance === "number" && typeof amount === "number" ? cents(balance - amount) : 0
    return Math.max(0, -before)
}

/**
 * The same, from their other running custody entries, once the audit entry has
 * been cleared after its 90 days. Entries within a minute of it may have been
 * written on either side of it, so those count only where they'd have it owe
 * less: this never says more was owed than was.
 */
export function owedFromEntries(others: readonly { amount: number; createdAt: Date }[], givenAt: Date): number {
    const before = others.reduce((sum, e) => {
        const apart = e.createdAt.getTime() - givenAt.getTime()
        return apart < -60_000 || (apart <= 60_000 && e.amount > 0) ? cents(sum + e.amount) : sum
    }, 0)
    return Math.max(0, -before)
}

/** A settlement can reduce a negative running balance as far as zero. */
export function settlementBalanceAfter(balance: number, amount: number): number | null {
    return balance < 0 && amount > 0 && amount <= -balance ? cents(balance + amount) : null
}

const GIVEN_LABELS = {
    any: ["cash_account_recipient_balance", "cash_account_recipient_balance_after"],
    task: ["advances_held_for_task", "advances_held_for_task_after"],
    client: ["advances_held_for_client", "advances_held_for_client_after"],
} as const

/**
 * What Give custody shows of the person's balance, before it and after it
 * once there's an amount. A running balance below zero is what the company
 * owes them, said so and with no minus; for a task or a client it's what's
 * held for that alone, and says so (LATER_CHANGES_PLAN.md §7.51).
 */
export function givenBalances(forKind: "any" | "task" | "client", before: number, after: number | null) {
    const owes = (balance: number) => forKind === "any" && balance < 0
    const [held, heldAfter] = GIVEN_LABELS[forKind]
    return [
        { label: owes(before) ? "advances_company_owes" : held, amount: owes(before) ? -before : before } as const,
        ...(after === null ? [] : [{ label: owes(after) ? "cash_account_owed_after" : heldAfter, amount: owes(after) ? -after : after } as const]),
    ]
}

/** Recipient balance after a recorded entry, using the already validated signed amount. */
export function recordedBalanceAfter(kind: RecordedKind, balance: number, amount: number): number | null {
    if (kind === "GIVEN") return cents(balance + amount)
    if (kind === "SETTLED") return settlementBalanceAfter(balance, amount)
    return balanceAfter(balance, amount)
}

/** A day as the form sends it, "2026-10-30", if it's one: a real day of the calendar. */
export function dayOf(raw: unknown): string | null {
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
    const date = new Date(`${raw}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : null
}

/** A day as the form offers it: today where the person is, "2026-10-30". */
export function todayHere(now: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * The refusals a screen says in the person's language, by the code the
 * server answers with; any other is shown as the server words it.
 */
export const REFUSAL_KEYS = {
    CASH_ADVANCES_OFF: "advances_off",
    CASH_ADVANCES_HELD: "advances_held_refusal",
    CASH_ADVANCE_NOT_AT_WORK: "advances_not_at_work",
    CASH_ADVANCE_MORE_THAN_HELD: "advances_more_than_held",
    CASH_ADVANCE_BELOW_ZERO: "advances_below_zero",
    CASH_ADVANCE_ALREADY_CONFIRMED: "advances_already_confirmed",
    CASH_ADVANCE_PHOTO_INVALID: "advances_photo_invalid",
    CASH_ADVANCE_DATE_INVALID: "advances_date_invalid",
    CASH_ADVANCE_FOR_INVALID: "advances_for_invalid",
    CASH_ADVANCE_FOR_OFF: "advances_for_off_refusal",
    CASH_ADVANCES_PURPOSE_HELD: "advances_purposes_held_refusal",
    CASH_ADVANCE_NOT_ON_TASK: "advances_not_on_task",
    CASH_ADVANCE_TASK_DONE: "advances_task_done",
    CASH_ADVANCE_CLIENT_ARCHIVED: "advances_client_archived",
    CASH_ADVANCE_NOTHING_HELD: "advances_nothing_held",
} as const satisfies Record<string, TranslationKey>

/** What to tell the person when the server refuses, in their language where it can be. */
export function refusalText(t: (key: TranslationKey) => string, answer: { code?: unknown; error?: unknown } | null | undefined): string {
    const key = typeof answer?.code === "string" ? (REFUSAL_KEYS as Record<string, TranslationKey>)[answer.code] : undefined
    if (key) return t(key)
    return typeof answer?.error === "string" && answer.error ? answer.error : t("error_generic")
}

/**
 * A day an entry keeps, "30 Oct 2026", as it is wherever the person is: a
 * day, not a moment, so it isn't moved by their time zone.
 */
export function dayLabel(day: string, locale: string): string {
    const date = new Date(`${day}T00:00:00Z`)
    if (Number.isNaN(date.getTime())) return day
    return date.toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

/**
 * The clients money may be given for, as the dialog offers them: each in the
 * page's language, an Arabic page's in Arabic order (LATER_CHANGES_PLAN.md
 * §3.1, 8m).
 */
export function clientChoices(clients: readonly { id: string; name: string; nameAr?: string | null }[], locale: Locale): { value: string; label: string }[] {
    return namedInOrder(clients, locale).map(c => ({ value: c.id, label: nameIn(locale, { en: c.name, ar: c.nameAr }) }))
}
