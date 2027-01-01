import { isDocumentNotice } from "@/lib/portal-document"
import { CLIENT_TAX_NOTICE, CLIENT_TAX_POSITION, PORTAL_TAX_NOTICES, PORTAL_TAX_POSITION } from "@/lib/tax-notices"
import { CLIENT_STATEMENT_APPROVED } from "@/lib/client-statement-notice"
import { attendanceNoticeTarget } from "@/lib/attendance-notice-target"
import { REPORT_NOTICE } from "@/lib/company-report-notice"

/** What of a notification says where it leads. */
export type NoticeForTarget = {
    id: string
    type: string
    relatedId: string | null
    messageKey?: string | null
    /** Whose it is; null for a Super Admin's. */
    userId: string | null
}

/**
 * Where a task's or an obligation's page has its rating card: the anchor the
 * page puts round it, named by the work, as a nested task's page shows every
 * task of its group, each with its own card.
 */
export const RATING_ANCHOR = "rating-"
export const ratingCard = (id: string) => `#${RATING_ANCHOR}${id}`

/**
 * A notice about a rating: given, excluded, completed without one, waiting
 * for one, or a reminder of one waiting. TASK_RATED, OBLIGATION_RATING_WAITING,
 * TASK_COMPLETED_UNRATED and the like.
 */
const aboutRating = (type: string) => /_(RATED|RATING_|COMPLETED_UNRATED)/.test(type)

/** One of the app's own addresses: "//host" and "/\host" are another site's, to a browser. */
const inApp = (path: string) => path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\")

/**
 * Where a notification leads (DESIGN.md §5.1): the page of what it's about,
 * or null for one with nowhere to go, which the bell's panel shows as a row
 * that isn't a link. Moved here from the bell, which followed the same
 * branches on a click, so its rows can be links.
 *
 * Attendance comes first, because ATTENDANCE_REQUEST also contains REQUEST,
 * whose branch reads an internal request's id (lib/attendance-notice-target.ts).
 * A notice that names its page itself is followed only to one of the app's.
 */
export function noticeTarget(n: NoticeForTarget): string | null {
    if (n.type === "CLIENT_PORTAL_SECURITY") return "/portal/security"
    // Before what it's about: one that says how many came is about no one line.
    if (n.type === CLIENT_TAX_NOTICE) return PORTAL_TAX_NOTICES
    if (n.type === CLIENT_TAX_POSITION) return PORTAL_TAX_POSITION
    const related = n.relatedId
    if (!related) return null
    const type = n.type.toUpperCase()
    const page = (path: string | null) => (path && inApp(path) ? path : null)
    const id = encodeURIComponent(related)
    if (isDocumentNotice(type)) return `/portal/documents?section=${id}`
    if (type === CLIENT_STATEMENT_APPROVED) return `/portal/statements/${id}`

    const attendance = attendanceNoticeTarget(type, related, n.messageKey)
    if (attendance) return page(attendance)
    // Its relatedId is a dashboard path, not an entity id. Roles and access left
    // the app on 2026-12-14 (LATER_CHANGES_PLAN.md §7.59): a notice that names
    // it has nowhere to go, rather than a page that isn't there.
    if (type.startsWith("ROLE_") && /^\/dashboard\/roles-and-access(?:[/?#]|$)/.test(related)) return null
    if (type.startsWith("ROLE_") || type.includes("SUBSCRIPTION")) return page(related)
    if (type.startsWith("TASK_REQUEST_")) return `/dashboard/requests/task-requests/${id}`
    // Deleted, there's nothing of theirs to open.
    if (type === "TASK_DELETED") return null
    // Its own page, not the list: the list shows ten at a time, active ones
    // first, so a finished task was rarely on the page shown and nothing was
    // picked out. A rating notice lands on that task's rating card, as an
    // obligation's does.
    if (type.includes("TASK")) return `/dashboard/tasks/${id}${aboutRating(type) ? ratingCard(id) : ""}`
    // Taken off one, it's no longer theirs to open (LATER_CHANGES_PLAN.md §7.33, 33a).
    if (type === "OBLIGATION_REMOVED") return null
    // Its own page, not the list, where it may not be on the page shown (LATER_CHANGES_PLAN.md §7.33, 33c-3).
    if (type.includes("OBLIGATION")) return `/dashboard/obligations/${id}${aboutRating(type) ? ratingCard(id) : ""}`
    // A request for more time, asked for or decided: on the Requests page (LATER_CHANGES_PLAN.md §7.34, 34b-1).
    if (type.startsWith("MORE_TIME")) return `/dashboard/requests?kind=moreTime&highlight=${id}`
    // On the one Requests page (UI_PLAN.md §2.3, part 2d).
    if (type.includes("DAY_OFF")) return `/dashboard/requests?kind=dayOff&highlight=${id}`
    // Settled early or its next installment moved: their own profile, where its card is (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454).
    if (type === "SALARY_ADVANCE_MANAGED") return n.userId ? `/dashboard/employees/${encodeURIComponent(n.userId)}` : null
    // Asked for, or decided (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452): before REQUEST, which SALARY_ADVANCE_REQUEST contains.
    if (type.startsWith("SALARY_ADVANCE")) return `/dashboard/requests?kind=salaryAdvance&highlight=${id}`
    // Its approval or its payment rolled back (LATER_CHANGES_PLAN.md §7.85): the Payroll page, on its month.
    if (type === "PAYROLL_ROLLED_BACK") return page(related)
    // Ready, or amended (LATER_CHANGES_PLAN.md §7.85): the payslip itself.
    if (type.startsWith("PAYSLIP_")) return `/dashboard/documents/payslip/${id}`
    // Sent, added for them, or decided (LATER_CHANGES_PLAN.md §7.25): the Costs page's Expenses, or My costs' for whose it is.
    if (type.startsWith("EXPENSE")) return `/dashboard/costs?tab=expenses&highlight=${id}`
    // A company report gone out (LATER_CHANGES_PLAN.md §7.73): Home, with it open.
    if (type === REPORT_NOTICE) return related === "week" || related === "month" ? `/dashboard?report=${related}` : null
    // A recurring fee stopped with its client (LATER_CHANGES_PLAN.md §7.61): the Client expenses tab, where the fees are.
    if (type === "CLIENT_FEE_STOPPED") return "/dashboard/costs?tab=client-expenses"
    // Their own pay history; a Super Admin has none.
    if (type.includes("BONUS") || type.includes("DEDUCTION")) return n.userId ? `/dashboard/employees/${encodeURIComponent(n.userId)}/history?highlight=${id}` : null
    // A decision on one's name change, on the one Requests page (part 5a).
    if (type.includes("PROFILE")) return `/dashboard/requests?kind=nameChange&highlight=${id}`
    if (type.includes("NOTE")) {
        // A record's page, with the note picked out unless it already is.
        const path = page(related)
        if (!path) return null
        if (path.includes("highlight=") || path.includes("noteId=")) return path
        return `${path}${path.includes("?") ? "&" : "?"}highlight=${encodeURIComponent(n.id)}`
    }
    // The person's own profile, which shows their leader, or the leader's team list.
    if (type.includes("TEAM")) return page(related)
    // The Requests page opens it on its tab, and on Waiting or Done by its status.
    if (type.includes("REQUEST")) return `/dashboard/requests?highlight=${id}`
    return null
}
