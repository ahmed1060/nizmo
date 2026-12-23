import type { StatusTone } from "@/components/ui/StatusBadge"
import type { TranslationKey } from "@/lib/translations"
import { dayOf } from "@/lib/cash-advances"
import { nameOnList } from "@/lib/saved-lists"

/**
 * A cost with no task (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5,
 * Expenses): money someone spent of their own for the company, to be paid
 * back. Its rules, shared by Add cost, Review and the server, so each says
 * the same and the server checks again what the screen said.
 */

export const EXPENSE_STATUSES = ["WAITING", "APPROVED", "REJECTED", "PAID"] as const
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number]

/** What it was for: needed, up to this many characters. */
export const EXPENSE_PURPOSE_MAX = 200

/** Why it's rejected: needed, up to this many characters, as a salary advance's. */
export const EXPENSE_REASON_MAX = 300

/** The most an amount may be: what its column, 12 digits with 2 decimals, holds. */
export const EXPENSE_AMOUNT_MAX = 9_999_999_999.99

/** The upload route's folder for a receipt: the company's receipts, as a task cost's. */
export const EXPENSE_RECEIPT_ACCEPT = ".jpg,.jpeg,.png,.gif,.webp,.pdf"

export type AmountRefusal = "EXPENSE_AMOUNT_NOT_NUMBER" | "EXPENSE_AMOUNT_NOT_POSITIVE" | "EXPENSE_AMOUNT_PIASTRE" | "EXPENSE_AMOUNT_TOO_LARGE"

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"

/** Arabic digits and separators as an English page types them: "١٬٢٧٠٫٥" is "1270.5". */
function latin(text: string): string {
    return text
        .replace(/[٠-٩]/g, d => String(ARABIC_DIGITS.indexOf(d)))
        .replace(/٫/g, ".")
        .replace(/[٬,\s]/g, "")
}

/**
 * The amount typed, if it can be one: more than 0, as it's money spent, not
 * owed; to the piastre, two decimals at most (12.50, not 12.505); and no more
 * than its column holds. What's wrong otherwise, which the screen says under
 * the field in the page's language.
 */
export function amountOf(raw: unknown, { allowZero = false } = {}): { amount: number } | { error: AmountRefusal } {
    let text: string
    if (typeof raw === "number") {
        if (!Number.isFinite(raw)) return { error: "EXPENSE_AMOUNT_NOT_NUMBER" }
        text = String(raw)
    } else if (typeof raw === "string") {
        text = latin(raw.trim())
    } else {
        return { error: "EXPENSE_AMOUNT_NOT_NUMBER" }
    }
    if (!/^-?\d+(\.\d+)?$/.test(text)) return { error: "EXPENSE_AMOUNT_NOT_NUMBER" }
    const amount = Number(text)
    if (amount < 0 || (!allowZero && amount === 0)) return { error: "EXPENSE_AMOUNT_NOT_POSITIVE" }
    if (/\.\d{3,}$/.test(text)) return { error: "EXPENSE_AMOUNT_PIASTRE" }
    if (amount > EXPENSE_AMOUNT_MAX) return { error: "EXPENSE_AMOUNT_TOO_LARGE" }
    return { amount }
}

/**
 * What custody pays of an expense being paid back (25b-1), as typed: more
 * than nothing, no more than the expense nor than what's held, to the
 * piastre; null otherwise. Arabic digits are read as Latin ones. The rest is
 * paid in cash. `held` is left out where the server checks it under its lock.
 */
export function custodyPartOf(raw: unknown, amount: number, held = Infinity): number | null {
    const text = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : typeof raw === "string" ? latin(raw.trim()) : ""
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
    const cents = Math.round(Number(text) * 100)
    if (cents <= 0 || cents > Math.round(amount * 100) || cents > Math.round(held * 100)) return null
    return cents / 100
}

/** What Pay back offers: custody, and how much they hold; and the next payslip, which month's, or none (25b-2). */
export type PayOffer = { custody: boolean; held: number; payslip: { year: number; month: number } | null; methods?: PayBackWay[] }

/**
 * What Pay back offers, read from the server's answer: custody, and how much
 * they hold, and the payslip's month. Null for anything else, as a failed
 * load, so it's never taken as holding none (Codex on PR 462).
 */
export function payOfferOf(body: unknown): PayOffer | null {
    const data = (body as { data?: { custody?: unknown; held?: unknown; payslip?: unknown; methods?: unknown } } | null)?.data
    if (!data || typeof data.custody !== "boolean" || typeof data.held !== "number" || !Number.isFinite(data.held)) return null
    const p = data.payslip as { year?: unknown; month?: unknown } | null | undefined
    const payslip = p && Number.isInteger(p.year) && Number.isInteger(p.month) && (p.month as number) >= 1 && (p.month as number) <= 12
        ? { year: p.year as number, month: p.month as number }
        : null
    const methods = Array.isArray(data.methods)
        ? data.methods.filter((method): method is PayBackWay => method === "CASH" || method === "CUSTODY" || method === "PAYSLIP")
        : undefined
    return { custody: data.custody, held: data.held, payslip, ...(methods && { methods }) }
}

/** How one is paid back: from their custody, in cash, or on the next payslip (25b-2). */
export type PayBackWay = "CUSTODY" | "CASH" | "PAYSLIP"

export function payBackWayOffered(offer: PayOffer, way: PayBackWay): boolean {
    return (!offer.methods || offer.methods.includes(way)) &&
        (way === "CASH" || (way === "CUSTODY" ? offer.custody : !!offer.payslip))
}

/**
 * Pay back while it's open (Codex on PR 462): which one it's for, what it
 * offers once loaded, whether the load failed, how it's paid and the amount
 * typed for custody. The dialog stays on the page between openings, so each
 * opening starts afresh and closing forgets it all.
 */
export type PayBackState = {
    shown: string | null
    offer: PayOffer | null
    failed: boolean
    way: PayBackWay
    typed: string
    tries: number
}

export const PAY_BACK_CLOSED: PayBackState = { shown: null, offer: null, failed: false, way: "CASH", typed: "", tries: 0 }

export type PayBackEvent =
    | { type: "open"; id: string }
    | { type: "close" }
    | { type: "loaded"; id: string; offer: PayOffer; amount: number }
    | { type: "failed"; id: string }
    | { type: "retry" }
    | { type: "way"; way: PayBackWay }
    | { type: "typed"; typed: string }

export function payBackStep(state: PayBackState, event: PayBackEvent): PayBackState {
    switch (event.type) {
        case "open":
            return state.shown === event.id ? state : { ...PAY_BACK_CLOSED, shown: event.id }
        case "close":
            return state.shown === null ? state : PAY_BACK_CLOSED
        case "loaded": {
            // A load for one no longer open is dropped.
            if (state.shown !== event.id) return state
            const { offer } = event
            const cash = payBackWayOffered(offer, "CASH")
            const custody = payBackWayOffered(offer, "CUSTODY")
            const way = custody && (offer.held > 0 || !cash) ? "CUSTODY" : cash ? "CASH" : "PAYSLIP"
            const amount = custody ? (!cash || offer.held <= 0 ? event.amount : Math.min(offer.held, event.amount)) : null
            return { ...state, offer, failed: false, way, typed: amount?.toFixed(2) ?? "" }
        }
        case "failed":
            return state.shown !== event.id ? state : { ...state, offer: null, failed: true }
        case "retry":
            return { ...state, offer: null, failed: false, tries: state.tries + 1 }
        case "way":
            return !state.offer || !payBackWayOffered(state.offer, event.way) ? state : { ...state, way: event.way }
        case "typed":
            return { ...state, typed: event.typed }
    }
}

/** The custody part it would pay, or null where custody isn't picked or the amount can't be used. */
export function payBackPart(state: PayBackState, amount: number): number | null {
    if (state.way !== "CUSTODY" || !state.offer || !payBackWayOffered(state.offer, "CUSTODY")) return null
    return payBackWayOffered(state.offer, "CASH") ? custodyPartOf(state.typed, amount) : amount
}

/** Whether Pay back may pay: this opening's offer loaded, and the way picked can be used. */
export function payBackReady(state: PayBackState, amount: number): boolean {
    if (!state.shown || !state.offer || state.failed || !payBackWayOffered(state.offer, state.way)) return false
    if (state.way === "PAYSLIP") return !!state.offer.payslip
    return state.way === "CASH" || payBackPart(state, amount) !== null
}

/**
 * Whether the day it was spent is allowed: a real day of the calendar, and
 * today or before by the company's day, as it's been spent already. `today`
 * is the company's day, "2026-11-29", worked out by the caller.
 */
export function dateAllowed(raw: unknown, today: string): boolean {
    const day = dayOf(raw)
    return !!day && day <= today
}

/** What it was for, trimmed, if it's there and not too long. */
export function purposeOf(raw: unknown): string | null {
    if (typeof raw !== "string") return null
    const text = raw.trim()
    return text && text.length <= EXPENSE_PURPOSE_MAX ? text : null
}

/** How long an expense's details may be (the owner's choice on PR 460). */
export const EXPENSE_DETAILS_MAX = 200

/**
 * Its details, trimmed: optional, so none when nothing's written; refused
 * (undefined) past 200 characters, or when it isn't text.
 */
export function detailsOf(raw: unknown): string | null | undefined {
    if (raw === undefined || raw === null) return null
    if (typeof raw !== "string") return undefined
    const text = raw.trim()
    if (!text) return null
    return text.length <= EXPENSE_DETAILS_MAX ? text : undefined
}

/** Why it's rejected, trimmed, if it's there and not too long: a rejection always says why. */
export function reasonOf(raw: unknown): string | null {
    if (typeof raw !== "string") return null
    const text = raw.trim()
    return text && text.length <= EXPENSE_REASON_MAX ? text : null
}

/** The company's Ask for receipts: off as it starts, and from what amount when on, 0 for every expense. */
export interface ReceiptRule { receiptsAsked: boolean; receiptFrom: number }

/** Whether an expense of this amount waits for its receipt before it's sent. */
export function receiptNeeded(rule: ReceiptRule, amount: number): boolean {
    return rule.receiptsAsked && amount >= rule.receiptFrom
}

/**
 * What's said under the receipt, as the amount is typed (DESIGN.md §5.5,
 * Expenses): needed and not attached, in waiting's colour; attached; or
 * optional, under the company's amount or wherever receipts aren't asked
 * for. With no amount yet, it's as under it.
 */
export function receiptHint(rule: ReceiptRule, amount: number | null, attached: boolean): { key: TranslationKey; tone: "waiting" | "muted" } {
    if (!rule.receiptsAsked) return { key: "expenses_receipt_optional", tone: "muted" }
    if (amount === null || !receiptNeeded(rule, amount)) return { key: "expenses_receipt_optional_under", tone: "muted" }
    return attached ? { key: "expenses_receipt_attached", tone: "muted" } : { key: "expenses_receipt_needed", tone: "waiting" }
}

/** Whether this person may change it: whoever added it, while it waits. Once it's decided, nobody. */
export function mayChange(expense: { status: ExpenseStatus; addedById: string }, viewerId: string): boolean {
    return expense.status === "WAITING" && expense.addedById === viewerId
}

const TONES: Record<ExpenseStatus, StatusTone> = { WAITING: "waiting", APPROVED: "progress", REJECTED: "problem", PAID: "good" }

/** Its status badge's colours: waiting's, the info colours, danger's and good's. */
export function statusTone(status: ExpenseStatus): StatusTone {
    return TONES[status]
}

/** Its status in words. */
export const STATUS_KEYS: Record<ExpenseStatus, TranslationKey> = {
    WAITING: "expenses_status_waiting",
    APPROVED: "expenses_status_approved",
    REJECTED: "expenses_status_rejected",
    PAID: "expenses_status_paid",
}

/** One row of the Expenses tab, or of My costs. */
export type ExpenseRow = {
    id: string
    userId: string
    personName: string
    addedById: string | null
    addedByName: string | null
    amount: string
    spentOn: string
    /** Its cost name, as typed or as the saved list has it. */
    purpose: string
    /** The saved cost name it's linked to, if any. */
    nameEntryId: string | null
    details: string | null
    receiptUrl: string | null
    status: ExpenseStatus
    createdAt: string
    updatedAt: string
    decidedAt: string | null
    decidedByName: string | null
    rejectionReason: string | null
    automaticPaymentFailure?: string | null
    /** Whoever added it, while it waits. */
    mayChange: boolean
    /** Whoever added it, and whoever may delete others' before approval, while it waits (§7.66). */
    mayDelete: boolean
    /** Whoever may approve it, while it waits. */
    mayDecide: boolean
    /** Whoever may pay it back, once it's approved (25b-1). */
    mayPay: boolean
    /** Paid back: how, what custody paid of it, when and by whom. */
    payWay: "CUSTODY" | "CASH" | "PAYSLIP" | "SETTLEMENT" | null
    fromCustody: string | null
    paidAt: string | null
    /** The day it was paid back, by the company's clock. */
    paidOn: string | null
    /** On a payslip (25b-2): the payroll month it's added to, or was paid on. */
    payslip: { year: number; month: number } | null
    paidByName: string | null
}

/** One of one's own costs on a task, on My costs' Task costs. */
export type OwnTaskCost = {
    id: string
    taskId: string
    taskTitle: string
    description: string | null
    amount: string
    fromAdvance: string
    paid: boolean
    createdAt: string
}

/** How many expenses, or task costs, a list shows at a time. */
export const EXPENSE_PAGE = 50

/** A total of the Expenses tab, across every page and the filters. */
export type ExpenseTotal = { amount: string; count: number }

/** A page of the Expenses tab, or of My costs' expenses. */
export type ExpensePage = {
    rows: ExpenseRow[]
    total: number
    pages: number
    page: number
    totals: { waiting: ExpenseTotal; approved: ExpenseTotal; paidThisMonth: ExpenseTotal }
    /** How many wait in all the viewer's reach, whatever the filters: the tab's count. */
    waiting: number
    /** Whose expenses the viewer may see, for the person filter. */
    persons: { id: string; name: string }[]
}

/** A page of My costs' task costs, with totals across every page. */
export type OwnTaskCostPage = {
    rows: OwnTaskCost[]
    total: number
    pages: number
    page: number
    totals: { outstanding: string; recordedThisMonth: string }
}

/**
 * The expense Review shows: as the list now has it, once the list is drawn
 * again, so a change made meanwhile is seen. Kept as it was when it's no
 * longer listed (deleted, or on another page); deciding it then is refused
 * by the server as changed, and the list is drawn again.
 */
export function latest(opened: ExpenseRow | null, rows: ExpenseRow[]): ExpenseRow | null {
    if (!opened) return null
    return rows.find(r => r.id === opened.id) ?? opened
}

/** A cost name as Add cost holds it: its text, and the saved name it was picked as, if any. */
export type ExpenseName = { text: string; entryId: string | null }

/**
 * The cost name Add cost sends (the owner's choice on PR 460): where the
 * company keeps cost names to its saved list, one of it, picked or typed as
 * it, with the list's spelling; else why not, to say under the field. If the
 * list doesn't answer, it's sent as it is, and the server checks it. Where
 * the list isn't asked for, it's sent as it is, and the server links one
 * typed as a saved name.
 */
export async function nameToSend(
    name: ExpenseName,
    fromListOnly: boolean,
    suggest: (typed: string) => Promise<readonly { id: string; name: string }[]>,
): Promise<{ name: ExpenseName } | { problem: "needed" | "not_listed"; typed: string }> {
    if (!fromListOnly) return { name }
    const checked = await nameOnList(name, suggest).catch(() => null)
    return checked ?? { name }
}

/** What Add cost or Change sends: the cost name, the saved name it's linked to, and its details with the rest. */
export function expenseBody(draft: {
    amount: string; spentOn: string; name: ExpenseName; details: string; receiptUrl: string | null
    forUserId?: string | null; seenAt?: string | null
}): Record<string, unknown> {
    return {
        amount: draft.amount, spentOn: draft.spentOn, purpose: draft.name.text, nameEntryId: draft.name.entryId, details: draft.details, receiptUrl: draft.receiptUrl,
        ...(draft.forUserId ? { forUserId: draft.forUserId } : {}),
        ...(draft.seenAt ? { seenAt: draft.seenAt } : {}),
    }
}
