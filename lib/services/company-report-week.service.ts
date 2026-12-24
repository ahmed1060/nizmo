import { can, type Actor } from "@/lib/permissions/can"
import { sessionHasModule } from "@/lib/features/require"
import { customPeriod, withPeriod } from "@/lib/appraisal-period"
import { companyWeekOn } from "@/lib/attendance/calendar"
import type { WeekReport } from "@/lib/company-report-week"
import { lastWeek, WEEK_RANKED_FROM, type ReportPeriod } from "@/lib/company-reports"
import { daysBetween, type ExpiryState } from "@/lib/record-expiry"
import { calendarDateStr } from "@/lib/time"
import { AppraisalService } from "./appraisal.service"
import { AttendancePolicyService } from "./attendance-policy.service"
import { waitingInDetail } from "./decisions.service"
import { filterTimeZone } from "./filter-zone"
import { overdueFor, overduePeople, type OverdueList } from "./overdue.service"
import { RecordService } from "./record.service"

/**
 * What the week's company report says (LATER_CHANGES_PLAN.md §7.73, PR 3):
 * what waits for its reader's own decision, what's overdue, the client records
 * expired or expiring, all as they are now, and last week's top three. Each
 * number links to the list that holds what it counted.
 *
 * Each part follows what the reader may see and the company's package: one
 * they don't have is null, and nothing is read for it. Overdue work names
 * nobody, only how many people it's with.
 */

type Reader = Actor & { id: string; role?: string | null; companyId?: string | null; featureAccess?: unknown }

/** The records nearest to expiring, under how many there are. */
const NEXT_RECORDS = 3

export async function weekReport(reader: Reader & { companyId: string }, now = new Date()): Promise<WeekReport> {
    const [zone, versions] = await Promise.all([filterTimeZone(reader.companyId), AttendancePolicyService.versions(reader.companyId)])
    const today = calendarDateStr(now, zone)
    const weeks = versions.map(v => ({ effectiveFrom: v.effectiveFrom, workWeek: v.body.workWeek }))
    const period = lastWeek(today, date => companyWeekOn(weeks, date))
    const daysAgo = daysAgoOn(today, zone)
    const [decisions, overdue, records, top] = await Promise.all([
        decisionsOf(reader, daysAgo), overdueOf(reader, daysAgo, now), recordsOf(reader), topOver(reader, period, now, WEEK_RANKED_FROM),
    ])
    return { period, decisions, overdue, records, top }
}

type DaysAgo = (at: Date | string | null | undefined) => number | null

/** How many of the company's days ago something was: a date, or a moment on one. */
export const daysAgoOn = (today: string, zone: string): DaysAgo => at => {
    if (!at) return null
    const day = typeof at === "string" && at.length === 10 ? at : calendarDateStr(new Date(at), zone)
    return Math.max(0, daysBetween(day, today))
}

/** Null for someone who decides nothing; one with nothing waiting is an empty list. */
async function decisionsOf(reader: Reader, daysAgo: DaysAgo) {
    const queues = await waitingInDetail(reader)
    if (queues.length === 0) return null
    return queues.filter(q => q.count > 0).map(({ oldest, ...queue }) => ({ ...queue, oldestDays: daysAgo(oldest) }))
}

async function overdueOf(reader: Reader, daysAgo: DaysAgo, now: Date) {
    const { tasks, obligations } = await overdueFor(reader, null, 1, now)
    if (!tasks && !obligations) return null
    const line = (list: OverdueList | null) => list && list.count > 0
        ? { count: list.count, href: list.href, oldestDays: daysAgo(list.oldest[0]?.due) } : null
    const lines = { tasks: line(tasks), obligations: line(obligations) }
    return { ...lines, people: lines.tasks || lines.obligations ? await overduePeople(reader, now) : 0 }
}

/** As the Records page's own filters find them, so each number is how many its list has. */
async function recordsOf(reader: Reader) {
    if (!sessionHasModule({ user: reader }, "RECORDS") || !can(reader, "records.view", { companyId: reader.companyId })) return null
    const list = async (expiry: ExpiryState, limit: number) => {
        const { data, total, today } = await RecordService.list({ user: reader } as never, { expiry, page: 1, limit })
        return {
            count: total, href: `/dashboard/records?expiry=${expiry}`,
            // The first to expire first; for those expired, the longest ago.
            next: data.map(r => ({ client: { name: r.client.name, nameAr: r.client.nameAr }, section: r.section.title, days: Math.abs(daysBetween(today, r.expiryDate!)) })),
        }
    }
    const [soon, expired] = await Promise.all([list("soon", NEXT_RECORDS), list("expired", 1)])
    return { soon, expired: { count: expired.count, href: expired.href, oldestDays: expired.next[0]?.days ?? null } }
}

/** A report's top three. Null with the company's appraisal off, or for someone it isn't shown to; empty with nobody rated enough. */
export async function topOver(reader: Reader & { companyId: string }, { from, to }: ReportPeriod, now: Date, rankedFrom?: number): Promise<WeekReport["top"]> {
    const days = customPeriod(from, to)
    const rows = await AppraisalService.top(reader, reader.companyId, days, now, rankedFrom)
    if (!rows) return null
    return {
        href: can(reader, "employees.view") ? withPeriod("/dashboard/employees?sort=performance_desc", days) : null,
        people: rows.map(row => ({
            id: row.id, points: row.points, count: row.count,
            name: { firstName: row.name.firstName, lastName: row.name.lastName, firstNameAr: row.name.firstNameAr, lastNameAr: row.name.lastNameAr },
            href: row.link ? withPeriod(`/dashboard/employees/${row.id}?mode=view`, days) : null,
        })),
    }
}
