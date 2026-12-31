import type { OverdueLine, WeekReport } from "@/lib/company-report-week"
import type { ReportPeriod } from "@/lib/company-reports"

/**
 * The month's company report as Home's dialog is given it (LATER_CHANGES_PLAN.md
 * §7.73, PR 5; lib/services/company-report-month.service.ts): what the company
 * did last month. A part its reader doesn't have is null. `before` is the
 * month before's, null for all of them where Nizmo has nothing of that month
 * to compare with.
 */
export type MonthReport = {
    period: ReportPeriod
    work: {
        tasks: Counted | null
        obligations: Counted | null
        /** Finished and waiting for its rating now, whenever it was finished: not among the completed until it's rated (UI_PLAN.md §4.9). */
        tasksToRate: Waiting | null
        obligationsToRate: Waiting | null
        onTime: (OnTime & { before: OnTime | null }) | null
        /** What was due that month and still isn't done. */
        lateTasks: OverdueLine | null
        lateObligations: OverdueLine | null
    } | null
    expenses: { staff: Approved | null; clients: Approved | null } | null
    /** Those that expired that month and weren't renewed; null with none too. */
    records: OverdueLine | null
    top: WeekReport["top"]
    /** Everything waiting for its reader's decision now, which the week's report has in full. */
    waiting: number | null
}

export type Waiting = { count: number; href: string }
export type Counted = { count: number; href: string; before: number | null }
/** Of the work completed, its rating included, that was handed in with a time kept, how much was by its deadline. */
export type OnTime = { done: number; of: number }
/** How many expenses were approved, and what they add up to. */
export type Approved = Counted & { total: number; totalBefore: number | null }
