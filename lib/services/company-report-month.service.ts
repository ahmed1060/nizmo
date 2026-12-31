import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { sessionHasModule } from "@/lib/features/require"
import { customPeriod, periodRange } from "@/lib/appraisal-period"
import { mayApproveClientExpenses } from "@/lib/client-expenses"
import type { Approved, MonthReport, OnTime, Waiting } from "@/lib/company-report-month"
import type { OverdueLine } from "@/lib/company-report-week"
import { lastMonth, type ReportPeriod } from "@/lib/company-reports"
import { OBLIGATIONS_AWAITING_RATING, obligationsCompletedIn, TASKS_AWAITING_RATING, tasksCompletedIn } from "@/lib/completed-work"
import { byCountingDeadline, countingDeadline, countingWithin, OVERDUE, overdueWork } from "@/lib/deadline-extension"
import { parseExpiryDay } from "@/lib/record-expiry"
import { calendarDateStr } from "@/lib/time"
import { daysAgoOn, topOver } from "./company-report-week.service"
import { waitingInDetail } from "./decisions.service"
import { ExpenseService } from "./expense.service"
import { ofSeenClients } from "./client-visibility"
import { filterTimeZone } from "./filter-zone"
import { workSeen } from "./overdue.service"

/**
 * What the month's company report says (LATER_CHANGES_PLAN.md §7.73, PR 5):
 * what was completed last month and how much of it on time, what was due then
 * and still isn't done, the expenses approved, the client records that
 * expired and weren't renewed, and the month's top three, beside the month
 * before. What waits for a decision is one number: the week's has it in full.
 *
 * As the week's, each part follows what its reader may see and the company's
 * package, and nothing is read for one they don't have.
 */

type Reader = Actor & { id: string; role?: string | null; companyId: string; featureAccess?: unknown }
type Range = { gte: Date; lt: Date }
type DaysAgo = ReturnType<typeof daysAgoOn>

export async function monthReport(reader: Reader, now = new Date()): Promise<MonthReport> {
    const zone = await filterTimeZone(reader.companyId)
    const today = calendarDateStr(now, zone)
    const period = lastMonth(today)
    const within = (days: ReportPeriod) => periodRange(customPeriod(days.from, days.to), now, zone)!
    const [month, before] = [within(period), within(lastMonth(period.from))]
    const asked = customPeriod(period.from, period.to)
    const daysAgo = daysAgoOn(today, zone)

    const [work, expenses, records, top, waiting] = await Promise.all([
        workOf(reader, month, before, asked, now, daysAgo), expensesOf(reader, month, before, asked), recordsOf(reader, period, daysAgo),
        topOver(reader, period, now), waitingInDetail(reader, zone).then(queues => queues.length ? queues.reduce((sum, q) => sum + q.count, 0) : null),
    ])
    const report = { period, work, expenses, records, top, waiting }
    // Compared only where there's something of the month before to compare with, as a company's first month has none.
    const earlier = [work?.tasks, work?.obligations, expenses?.staff, expenses?.clients].some(part => part?.before)
    return earlier ? report : alone(report)
}

/** The same without the month before. */
function alone({ work, expenses, ...rest }: MonthReport): MonthReport {
    const counted = <T extends { before: unknown }>(part: T | null) => part && { ...part, before: null }
    const approved = (part: Approved | null) => part && { ...part, before: null, totalBefore: null }
    return {
        ...rest,
        work: work && { ...work, tasks: counted(work.tasks), obligations: counted(work.obligations), onTime: counted(work.onTime) },
        expenses: expenses && { staff: approved(expenses.staff), clients: approved(expenses.clients) },
    }
}

type Handed = { deadline: Date; extendedTo: Date | null; handedInAt: Date | null }

/** By the date that counts, its extension once extended. Handed in before its time was kept, it's in neither number. */
function onTimeOf(rows: Handed[]): OnTime | null {
    const handed = rows.filter(r => r.handedInAt)
    return handed.length ? { done: handed.filter(r => r.handedInAt! <= countingDeadline(r)).length, of: handed.length } : null
}

async function workOf(reader: Reader, month: Range, before: Range, asked: string, now: Date, daysAgo: DaysAgo): Promise<MonthReport["work"]> {
    const { tasks, obligations } = workSeen(reader)
    if (!tasks && !obligations) return null
    const select = { deadline: true, extendedTo: true, handedInAt: true } as const
    // Due that month by the date that counts, and still being worked on.
    const dueThen = countingWithin(month.gte, month.lt)
    const taskRows = (more: Prisma.TaskWhereInput[]): Promise<Handed[]> => tasks ? prisma.task.findMany({ where: { AND: [tasks.where, ...more] }, select }) : Promise.resolve([])
    const obligationRows = (more: Prisma.ObligationWhereInput[]): Promise<Handed[]> => obligations ? prisma.obligation.findMany({ where: { AND: [obligations.where, ...more] }, select }) : Promise.resolve([])

    const [doneTasks, doneObligations, tasksBefore, obligationsBefore, tasksToRate, obligationsToRate, lateTasks, lateObligations] = await Promise.all([
        taskRows([tasksCompletedIn(month)]), obligationRows([obligationsCompletedIn(month)]),
        taskRows([tasksCompletedIn(before)]), obligationRows([obligationsCompletedIn(before)]),
        taskRows([TASKS_AWAITING_RATING]), obligationRows([OBLIGATIONS_AWAITING_RATING]),
        taskRows([overdueWork(now), dueThen]), obligationRows([overdueWork(now), dueThen]),
    ])
    const late = (rows: Handed[], href: string | undefined): OverdueLine | null =>
        rows.length && href ? { count: rows.length, href, oldestDays: daysAgo(countingDeadline(byCountingDeadline(rows)[0])) } : null
    const toRate = (rows: Handed[], href: string | undefined): Waiting | null => rows.length && href ? { count: rows.length, href } : null
    const onTime = onTimeOf([...doneTasks, ...doneObligations])
    return {
        tasks: tasks && { count: doneTasks.length, href: tasks.href({ completed: asked }), before: tasksBefore.length },
        obligations: obligations && { count: doneObligations.length, href: obligations.href({ completed: asked }), before: obligationsBefore.length },
        tasksToRate: toRate(tasksToRate, tasks?.href({ status: "AWAITING_RATING" })),
        obligationsToRate: toRate(obligationsToRate, obligations?.href({ status: "AWAITING_RATING" })),
        onTime: onTime && { ...onTime, before: onTimeOf([...tasksBefore, ...obligationsBefore]) },
        lateTasks: late(lateTasks, tasks?.href({ status: OVERDUE, due: asked })),
        lateObligations: late(lateObligations, obligations?.href({ status: OVERDUE, due: asked })),
    }
}

/** As far as each Costs tab reaches, so each number is how many its list has. */
async function expensesOf(reader: Reader, month: Range, before: Range, asked: string): Promise<MonthReport["expenses"]> {
    if (!sessionHasModule({ user: reader }, "COSTS")) return null
    const { companyId } = reader
    const approved = async (tab: string, read: (period: Range) => Promise<{ count: number; total: number }>): Promise<Approved> => {
        const [now, then] = await Promise.all([read(month), read(before)])
        return { ...now, href: `/dashboard/costs?${new URLSearchParams({ tab, approved: asked })}`, before: then.count, totalBefore: then.total }
    }
    const [staff, clients] = await Promise.all([
        can(reader, "expenses.approve") || can(reader, "expenses.pay")
            ? approved("expenses", period => ExpenseService.approvedTotal({ user: reader as never }, companyId, period)) : null,
        mayApproveClientExpenses(reader) || canCompanyWide(reader, "charges.view") ? approved("client-expenses", async period => {
            const { _count, _sum } = await prisma.clientExpense.aggregate({ where: { companyId, approvedAt: period, ...ofSeenClients(reader) }, _count: { _all: true }, _sum: { amount: true } })
            return { count: _count._all, total: Number(_sum.amount ?? 0) }
        }) : null,
    ])
    return staff || clients ? { staff, clients } : null
}

/** Active clients' whose date fell in the month and is still that one; the Records page's Expired filter, active clients' alone, has them once kept to the month. */
async function recordsOf(reader: Reader, { from, to }: ReportPeriod, daysAgo: DaysAgo): Promise<OverdueLine | null> {
    if (!sessionHasModule({ user: reader }, "RECORDS") || !can(reader, "records.view", { companyId: reader.companyId })) return null
    const { _count, _min } = await prisma.clientRecord.aggregate({
        where: { section: { client: { companyId: reader.companyId, archivedAt: null, ...ofSeenClients(reader).client } }, expiryDate: { gte: parseExpiryDay(from)!, lte: parseExpiryDay(to)! } },
        _count: { _all: true }, _min: { expiryDate: true },
    })
    if (!_count._all) return null
    return { count: _count._all, href: `/dashboard/records?expiry=expired&expiredIn=${customPeriod(from, to)}`, oldestDays: daysAgo(_min.expiryDate!.toISOString().slice(0, 10)) }
}
