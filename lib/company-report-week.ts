import type { DecisionKey } from "@/lib/decisions"
import type { ReportPeriod } from "@/lib/company-reports"
import type { PersonNames } from "@/lib/names"
import type { RequestKind } from "@/lib/requests/kinds"

/**
 * The week's company report as Home's dialog is given it (LATER_CHANGES_PLAN.md
 * §7.73, PR 3; lib/services/company-report-week.service.ts). A part its reader
 * doesn't have is null. Days are whole ones on the company's calendar, null
 * where how long isn't known.
 */
export type WeekReport = {
    /** Last week, which the top three are about; every other number is as it is now. */
    period: ReportPeriod
    /** The queues with something waiting, in the order they're shown. */
    decisions: WeekDecision[] | null
    overdue: {
        tasks: OverdueLine | null
        obligations: OverdueLine | null
        /** How many people they're with, together. */
        people: number
    } | null
    records: {
        soon: { count: number; href: string; next: { client: { name: string; nameAr: string | null }; section: string; days: number }[] }
        expired: OverdueLine
    } | null
    top: { href: string | null; people: { id: string; name: PersonNames; points: number; count: number; href: string | null }[] } | null
}

/** What needs its reader, added up: waiting for their decision, overdue, and client records expired or expiring. */
export const weekNeeds = ({ decisions, overdue, records }: WeekReport) => ({
    waiting: (decisions ?? []).reduce((sum, queue) => sum + queue.count, 0),
    late: (overdue?.tasks?.count ?? 0) + (overdue?.obligations?.count ?? 0),
    expiring: (records?.soon.count ?? 0) + (records?.expired.count ?? 0),
})

export type OverdueLine = { count: number; href: string; oldestDays: number | null }
export type WeekDecision = OverdueLine & { key: DecisionKey; total?: number; kinds?: { kind: RequestKind; count: number }[] }
