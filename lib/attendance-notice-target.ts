/**
 * Where an attendance notification opens (ATTENDANCE_PLAN.md §13.4): the
 * Attendance page. Checked before the bell's other branches, because
 * ATTENDANCE_REQUEST also contains REQUEST, whose branch reads an internal
 * request's id and opens the Requests page — the wrong product (review on #15).
 *
 * Permission hours, a mission or a missing punch, waiting for whoever decides
 * it or decided for whoever asked, opens the one Requests page, with the
 * request picked out, since they're asked for and decided there (UI_PLAN.md
 * §2.3, part 3c). Its notice's key says which it was; an older notice without
 * one opens the Attendance page, as before.
 *
 * A new phone waiting opens it on the Requests page, where it's decided
 * (part 4d); its notice names the page itself. One sent before named the
 * Attendance page's tab that only points there now, so it opens the
 * Requests page's phones instead. Overtime waiting names its page too, one
 * day or several (LATER_CHANGES_PLAN.md §7.80).
 */
export const ATTENDANCE_PAGE = "/dashboard/attendance"

/** The notices of a request of a kind on the Requests page, waiting for its reader or decided for them, and which kind. */
const ON_REQUESTS_PAGE: Record<string, string> = {
    notice_att_permission_requested: "permission",
    notice_att_mission_requested: "mission",
    notice_att_missing_reported: "missingPunch",
    notice_att_permission_approved: "permission",
    notice_att_permission_rejected: "permission",
    notice_att_missing_approved: "missingPunch",
    notice_att_missing_rejected: "missingPunch",
    // Missions (ATTENDANCE_PLAN.md §6.10, PR 283).
    notice_att_mission_approved: "mission",
    notice_att_mission_rejected: "mission",
    // An approved one cancelled (decision 25, PR 285).
    notice_att_mission_cancelled: "mission",
}

/** Where a notice about a new phone sent deciders before part 4d. */
const OLD_PHONE_REQUESTS = "/dashboard/attendance?tab=requests"

export function attendanceNoticeTarget(type: string, relatedId: string | null, messageKey?: string | null): string | null {
    if (!type.toUpperCase().startsWith("ATTENDANCE")) return null
    if (relatedId === OLD_PHONE_REQUESTS && messageKey === "notice_att_phone_requested") return "/dashboard/requests?tab=review&kind=phone"
    if (relatedId?.startsWith("/")) return relatedId
    const kind = messageKey ? ON_REQUESTS_PAGE[messageKey] : undefined
    if (kind && relatedId) return `/dashboard/requests?kind=${kind}&highlight=${encodeURIComponent(relatedId)}`
    return ATTENDANCE_PAGE
}
