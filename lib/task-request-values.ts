import { z } from "zod"
import type { PersonNames } from "@/lib/names"

export const MAX_TASK_REFERENCE_AMOUNT = 9_999_999_999.99

export const taskReferenceAmount = z.number().min(0).max(MAX_TASK_REFERENCE_AMOUNT).multipleOf(0.01)

/**
 * Fees and expected cost start empty, with 0 only as a placeholder, so whoever
 * fills them types a number without clearing a 0 first (product owner,
 * 2026-12-14). A request keeps an empty amount as null while it waits; a real
 * 0 is written only when it's approved, or when a task is created.
 */
export const optionalTaskReferenceAmount = taskReferenceAmount.nullable().default(null)

/** What an amount box shows: empty for none or 0, so the 0 placeholder shows. */
export function taskReferenceAmountText(amount: number | null | undefined) {
    return amount ? String(amount) : ""
}

/** An amount box's text as a value: null when left empty. */
export function taskReferenceAmountValue(text: string) {
    return text.trim() === "" ? null : Number(text)
}

/** A stored amount, kept empty (null) where none was given yet. */
export function storedTaskReferenceAmount(amount: { toString(): string } | number | null) {
    return amount == null ? null : Number(amount)
}

export const taskRequestFields = z.object({
    title: z.string().trim().min(3).max(100),
    description: z.string().trim().min(10).max(1000),
    clientId: z.string().min(1).nullish(),
    fees: optionalTaskReferenceAmount,
    expectedCost: optionalTaskReferenceAmount,
})

/**
 * A new request, optionally for renewing one of the client's records
 * (LATER_CHANGES_PLAN.md §7.62): the request then takes that record's client.
 */
export const taskRequestSubmit = taskRequestFields.extend({ recordId: z.string().min(1).nullish() })

export const taskRequestDecision = z.discriminatedUnion("decision", [
    taskRequestFields.extend({ decision: z.literal("APPROVED") }),
    taskRequestFields.extend({ decision: z.literal("REJECTED"), reason: z.string().trim().min(1).max(500) }),
])

export const taskRequestClose = z.object({ reason: z.string().trim().min(1).max(500) })

/**
 * Where a request stands, as the approved mockup words it (canvas
 * KwRyaaZ6ZfZ7yeWRRX5TAf, §7.50): waiting for review, rejected, ready to
 * create, created, or closed as not created.
 */
export const TASK_REQUEST_STATES = ["waiting", "ready", "created", "not_created", "rejected"] as const
export type TaskRequestState = typeof TASK_REQUEST_STATES[number]

/**
 * A listed request as its card shows it: where it stands, the day it was sent,
 * its client and money, and any reason. Kept here, not beside the service, so a
 * screen can name it without its import reaching the database (client-bundle.test.ts).
 */
export type TaskRequestRow = {
    id: string; title: string; state: TaskRequestState; day: string; requester: PersonNames
    clientName: string | null; clientNameAr: string | null; fees: number | null; expectedCost: number | null; reason: string | null
}

export function taskRequestState(row: { status: string; taskCreatedAt: Date | string | null; closedAt: Date | string | null }): TaskRequestState {
    if (row.status === "PENDING") return "waiting"
    if (row.status === "REJECTED") return "rejected"
    if (row.taskCreatedAt) return "created"
    return row.closedAt ? "not_created" : "ready"
}

export function taskRequestStateOf(value: string | null | undefined): TaskRequestState | undefined {
    return TASK_REQUEST_STATES.find(state => state === value)
}

/**
 * The filter's own choice beside the states: what waits on the viewer, as the
 * side bar and Home count it (§7.55, §7.74): those waiting for a review they
 * may give, and the approved ones ready for a task they may create.
 */
export const WAITING_ON_ME = "on_me"
export type TaskRequestStateFilter = TaskRequestState | typeof WAITING_ON_ME

/**
 * The Task requests page's filter bar (§7.55): one list, narrowed by where a
 * request stands (none is every one), the days it was sent between, and words
 * in its title, client or who asked.
 */
export type TaskRequestFilters = { state?: TaskRequestStateFilter; from?: string; to?: string; search?: string }

export function taskRequestFiltersOf(params: Record<string, string | undefined>): TaskRequestFilters {
    const day = (value: string | undefined) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined
    const search = params.search?.trim().slice(0, 100)
    return { state: params.state === WAITING_ON_ME ? WAITING_ON_ME : taskRequestStateOf(params.state), from: day(params.from), to: day(params.to), search: search || undefined }
}

/**
 * The record a request renews (LATER_CHANGES_PLAN.md §7.62), as its form and
 * its page name it: its text, and the day it expired or expires.
 */
export type LinkedRecord = {
    id: string; content: string; day: string | null; expired: boolean
    /** Whether the viewer may open it, for its "View record" link. */
    canOpen: boolean
}

export type TaskRequestFields = z.infer<typeof taskRequestFields>
export type TaskRequestSubmit = z.infer<typeof taskRequestSubmit>
export type TaskRequestDecision = z.infer<typeof taskRequestDecision>
export type TaskRequestClose = z.infer<typeof taskRequestClose>

export function taskRequestHref(id: string) {
    return `/dashboard/requests/task-requests/${encodeURIComponent(id)}`
}

export type TaskRequestPrefill = TaskRequestFields & {
    id: string
    companyId: string
    client: { id: string; name: string; nameAr: string | null } | null
}

/** "800.00 EGP", as money is written everywhere else. */
export function taskReferenceMoney(amount: number | null, locale: string) {
    const digits = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `${digits.format(amount ?? 0)} ${locale === "ar" ? "ج.م" : "EGP"}`
}

const ERROR_KEYS = {
    TASK_REQUEST_NOT_FOUND: "task_request_not_found",
    TASK_REQUEST_CLIENT: "task_request_unavailable_client",
    TASK_REQUEST_DECIDED: "task_request_already_decided",
    TASK_REQUEST_NOT_READY: "task_request_not_ready",
    TASK_REQUEST_ALREADY_CREATED: "task_request_already_created",
    TASK_REQUEST_CLOSED: "task_request_already_closed",
    RECORD_NOT_FOUND: "task_request_record_unavailable",
    RECORD_RENEWAL_OPEN: "task_request_record_renewal_open",
} as const

export function taskRequestErrorKey(code?: string) {
    return ERROR_KEYS[code as keyof typeof ERROR_KEYS] ?? "error_generic"
}
