import { z } from "zod"

export const MAX_TASK_REFERENCE_AMOUNT = 9_999_999_999.99

export const taskReferenceAmount = z.number().min(0).max(MAX_TASK_REFERENCE_AMOUNT).multipleOf(0.01)

export const taskRequestFields = z.object({
    title: z.string().trim().min(3).max(100),
    description: z.string().trim().min(10).max(1000),
    clientId: z.string().min(1).nullish(),
    fees: taskReferenceAmount.default(0),
    expectedCost: taskReferenceAmount.default(0),
})

export const taskRequestDecision = z.discriminatedUnion("decision", [
    taskRequestFields.extend({ decision: z.literal("APPROVED") }),
    taskRequestFields.extend({ decision: z.literal("REJECTED"), reason: z.string().trim().min(1).max(500) }),
])

export type TaskRequestQueue = "mine" | "review" | "create"

export type TaskRequestFields = z.infer<typeof taskRequestFields>
export type TaskRequestDecision = z.infer<typeof taskRequestDecision>

export function taskRequestHref(id: string) {
    return `/dashboard/requests/task-requests/${encodeURIComponent(id)}`
}

export type TaskRequestPrefill = TaskRequestFields & {
    id: string
    companyId: string
    client: { id: string; name: string; nameAr: string | null } | null
}

export function taskReferenceMoney(amount: number, locale: string) {
    return new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", {
        style: "currency", currency: "EGP",
    }).format(amount)
}

const ERROR_KEYS = {
    TASK_REQUEST_NOT_FOUND: "task_request_not_found",
    TASK_REQUEST_CLIENT: "task_request_unavailable_client",
    TASK_REQUEST_DECIDED: "task_request_already_decided",
    TASK_REQUEST_NOT_READY: "task_request_not_ready",
    TASK_REQUEST_ALREADY_CREATED: "task_request_already_created",
} as const

export function taskRequestErrorKey(code?: string) {
    return ERROR_KEYS[code as keyof typeof ERROR_KEYS] ?? "error_generic"
}
