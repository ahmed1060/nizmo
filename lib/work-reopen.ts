import type { NoticeText } from "@/lib/notice"
import { calendarDateStr, calendarParts } from "@/lib/time"
import type { Target } from "@/lib/permissions/can"
import { countingDeadline, moreTimeReasonOf, redoDaysOf } from "@/lib/deadline-extension"

export type ReopenPermission = "tasks.revert" | "obligations.revert"
export type ReopenInput = { reason?: unknown; days?: unknown }

const REQUIRES_NEW_DEADLINE = ["PENDING_CONFIRMATION", "AWAITING_RATING", "COMPLETED"]
const REOPENABLE = [...REQUIRES_NEW_DEADLINE, "APPROVED", "REJECTED"]

export function canReopenStatus(status: string) {
    return REOPENABLE.includes(status)
}

type ReopenableWork = Parameters<typeof countingDeadline>[0] & { status: string }

export function reopenDeadlineMode(item: ReopenableWork, now: number): "keep" | "extend" | "blocked" {
    if (!canReopenStatus(item.status)) return "blocked"
    if (countingDeadline(item).getTime() > now) return "keep"
    return REQUIRES_NEW_DEADLINE.includes(item.status) ? "extend" : "blocked"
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

export function readReopenDetails(input: ReopenInput | undefined, item: ReopenableWork) {
    const reason = moreTimeReasonOf(input?.reason)
    if (!reason) throw new Error("WORK_REVERT_REASON_NEEDED")
    const mode = reopenDeadlineMode(item, Date.now())
    if (mode === "blocked") throw new Error("WORK_REVERT_OVERDUE")
    const extension = redoDaysOf(input?.days)
    if (!extension) throw new Error("EXTEND_DAYS_INVALID")
    if (mode === "extend" && extension.days === null) throw new Error("WORK_REVERT_DEADLINE_NEEDED")
    if (mode === "keep" && extension.days !== null) throw new Error("NOT_PAST_DEADLINE")
    return { reason, days: extension.days }
}

export function reopenedWorkNotice(
    work: ReopenableWork & { title: string }, reason: string, extendedTo: Date | null, timeZone: string,
): NoticeText {
    const { title } = work
    if (work.status !== "PENDING_CONFIRMATION") return { key: "notice_work_sent_back", params: { title, reason } }

    const deadline = extendedTo ?? countingDeadline(work)
    const { hour, minute } = calendarParts(deadline, timeZone)
    const time = [hour, minute].map(part => String(part).padStart(2, "0")).join(":")
    return {
        key: "notice_submission_sent_back",
        params: { title, reason, date: { date: `${calendarDateStr(deadline, timeZone)}T00:00:00.000Z` }, time: { time } },
    }
}
