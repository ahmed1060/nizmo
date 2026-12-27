import type { ReportKind } from "@/lib/company-reports"
import { optional, type NoticeKey, type NoticeText } from "@/lib/notice"

/**
 * The notice that a company report has gone out (LATER_CHANGES_PLAN.md §7.73,
 * PR 6): a line in its reader's bell, which reaches their devices as any
 * other does (§7.76), in a kind of its own. It says how many wait for their
 * decision and how many are overdue, and no name or amount.
 */

export const REPORT_NOTICE = "COMPANY_REPORT"
const BOTH = "notice_report_both"
const ALONE = { WEEKLY: "notice_report_week", MONTHLY: "notice_report_month" } as const satisfies Record<ReportKind, NoticeKey>

/** The notices that opening a report of a kind answers. */
export const noticesOf = (kind: ReportKind): NoticeKey[] => [ALONE[kind], BOTH]

/** A report put out to someone, with what it counted: `late` is null for a month's, which isn't about what's late now. */
export type PutOut = { kind: ReportKind; waiting: number; late: number | null; needsThem: boolean }

/**
 * One notice for what went out to someone today, or null for none: a week's
 * with nothing that needs them has the email alone. A week's and a month's on
 * the same day are one notice, which opens the week's.
 */
export function reportNotice(out: readonly PutOut[]): { text: NoticeText; relatedId: "week" | "month" } | null {
    const week = out.find(r => r.kind === "WEEKLY")
    const month = out.find(r => r.kind === "MONTHLY")
    const about = week ?? month
    if (!about || (!month && !about.needsThem)) return null
    const { waiting, late } = about
    return {
        text: {
            key: week && month ? BOTH : ALONE[about.kind],
            params: {
                waiting: optional("notice_report_waiting", { n: waiting }, waiting),
                late: optional("notice_report_late", { n: late ?? 0 }, late),
            },
        },
        relatedId: week ? "week" : "month",
    }
}
