import type { Target } from "@/lib/permissions/can"
import { countingDeadline, moreTimeReasonOf, redoDaysOf } from "@/lib/deadline-extension"

export type ReopenPermission = "tasks.revert" | "obligations.revert"
export type ReopenInput = { reason?: unknown; days?: unknown }

const REOPENABLE = ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED"]

export function canReopenStatus(status: string) {
    return REOPENABLE.includes(status)
}

export function mayReopen(
    can: (permission: ReopenPermission, target: Target) => boolean,
    permission: ReopenPermission,
    work: { companyId?: string | null; assignees?: readonly { id: string; teamLeaderId?: string | null }[] },
) {
    const { companyId, assignees } = work
    if (!assignees?.length) return can(permission, { companyId })
    return assignees.every(person => can(permission, { companyId, userId: person.id, teamLeaderId: person.teamLeaderId }))
}

export function hasPaidTaskCosts(task: { paymentStatus: string; memberPaymentStatus?: unknown }) {
    const shares = task.memberPaymentStatus
    return task.paymentStatus !== "PENDING_PAYMENT" ||
        (!!shares && typeof shares === "object" && Object.values(shares).some(status => status === "PAID"))
}

export function readReopenDetails(input: ReopenInput | undefined, item: Parameters<typeof countingDeadline>[0]) {
    const reason = moreTimeReasonOf(input?.reason)
    if (!reason) throw new Error("WORK_REVERT_REASON_NEEDED")
    const extension = redoDaysOf(input?.days)
    if (!extension) throw new Error("EXTEND_DAYS_INVALID")
    if (extension.days !== null && countingDeadline(item).getTime() > Date.now()) throw new Error("NOT_PAST_DEADLINE")
    return { reason, days: extension.days }
}
