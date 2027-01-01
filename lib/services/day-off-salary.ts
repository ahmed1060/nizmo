import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { MAX_DAYS } from "@/lib/adjustment-form"
import { allDates } from "@/lib/day-off-range"
import { countedDates, datesByDeduction, daysOn, splitByMonth, type LeaveSpan } from "@/lib/day-off-months"
import { employedDateReader, type EmploymentEventRow, type EmploymentEventType } from "@/lib/employment"
import { monthKeyOf, nextMonth } from "@/lib/payroll-period"
import { DAY_OFF_LINE_LABEL } from "@/lib/payslip-line-label"
import { deductedDateReader } from "@/lib/suspension-pay"
import { calendarDateStr } from "@/lib/time"
import { lockMonths, reachOf } from "./attendance-lock"
import { filterTimeZone } from "./filter-zone"

/**
 * Leave taken out of salary (LATER_CHANGES_PLAN.md §7.68): each of its days
 * comes out of the payroll month that counts it, whatever month it's
 * approved in, one adjustment for each month. A company's payroll can close
 * before the calendar month ends, so a day after the close is the next
 * month's (§7.10).
 *
 * A month whose payroll is approved or paid takes nothing more, so its days
 * come out of the first month after the latest approved, as the first day
 * leave may be asked for is read (`requestDaysBasis`).
 *
 * The adjustments themselves are SalaryService's to write.
 */

type Tx = Prisma.TransactionClient
type Leave = {
    id: string
    userId: string
    date: Date | string
    endDate: Date | string | null
    user: { companyId: string | null }
}

const iso = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
const keyOf = (r: { year: number; month: number }) => monthKeyOf(r.year, r.month)
const periodOf = (key: string) => ({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) })
const round = (n: number) => Math.round(n * 100) / 100

/** The payroll month each date belongs to; its calendar month for someone with no company. */
async function monthReader(db: Tx | typeof prisma, companyId: string | null, dates: readonly string[]): Promise<(date: string) => string> {
    if (!companyId) return d => d.slice(0, 7)
    const { PayrollPeriodService } = await import("./payroll-period.service")
    const months = await PayrollPeriodService.payrollMonthsOf(db, companyId, dates)
    return d => months.get(d) ?? d.slice(0, 7)
}

/** The first month after the latest approved or paid payroll, or null where there's none. */
export async function afterApproved(tx: Tx, companyId: string): Promise<string | null> {
    const approved = await tx.payrollRun.findFirst({
        where: { companyId, status: { in: ["APPROVED", "PAID"] } },
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
    })
    return approved ? keyOf(nextMonth(approved.year, approved.month)) : null
}

/**
 * The months' locks payroll approval takes, held for the leave's days and any
 * months it was deducted in, then the first month still open, held too: read
 * under the locks, so none of them is approved before what's written here.
 */
async function lockAndReadOpen(tx: Tx, companyId: string | null, dates: readonly string[], deductedIn: readonly string[] = []): Promise<string | null> {
    if (!companyId) return null
    // Every month from the leave's first to the last of them, none skipped.
    const known = [...dates.flatMap(reachOf), ...deductedIn].sort()
    const held: string[] = []
    for (let m = known[0]; m <= known[known.length - 1]; m = keyOf(nextMonth(periodOf(m).year, periodOf(m).month))) held.push(m)
    await lockMonths(tx, companyId, held)
    let open = await afterApproved(tx, companyId)
    // Only a month after the ones held is taken here, so locks are always taken in month order.
    while (open && open > dates[0].slice(0, 7)) {
        await lockMonths(tx, companyId, [open])
        const again = await afterApproved(tx, companyId)
        if (again === open) break
        open = again
    }
    return open
}

/** Holds the months changing what this leave took out of salary would, before its request is read (LATER_CHANGES_PLAN.md §7.66). */
export async function holdLeaveMonths(tx: Tx, leave: Leave): Promise<void> {
    const before = await tx.salaryAdjustment.findMany({ where: { userId: leave.userId, source: "DAY_OFF", sourceId: leave.id }, select: { year: true, month: true } })
    await lockAndReadOpen(tx, leave.user.companyId, countedDates(iso(leave.date), leave.endDate ? iso(leave.endDate) : null), before.map(keyOf))
}

type Settled = { lastDay: string; month: string; madeAt: Date }

/** The final settlements people have had, by person: the last working day of each in its company's zone, its month, and when it was made. */
async function settlementsOf(db: Tx | typeof prisma, userIds: readonly string[], asOf?: Date | null): Promise<Map<string, Settled[]>> {
    const rows = await db.finalSettlement.findMany({ where: { userId: { in: [...userIds] } }, select: { userId: true, companyId: true, lastWorkingDay: true, createdAt: true } })
    const out = new Map<string, Settled[]>()
    for (const s of rows) {
        if (asOf && s.createdAt > asOf) continue
        const lastDay = calendarDateStr(s.lastWorkingDay, await filterTimeZone(s.companyId, db))
        out.set(s.userId, [...out.get(s.userId) ?? [], { lastDay, month: lastDay.slice(0, 7), madeAt: s.createdAt }])
    }
    return out
}

const checkDays = (days: number, least: number) => {
    if (!Number.isFinite(days) || days < least || days > MAX_DAYS) throw new Error("INVALID_ADJUSTMENT_AMOUNT")
}

/** One month's part. Its salary is that month's own, from the salary history: one already changed for January is January's. */
async function deduct(tx: Tx, leave: Pick<Leave, "id" | "userId">, month: string, days: number): Promise<{ type: string; id: string }> {
    const { SalaryService } = await import("./salary.service")
    const { adjustment } = await SalaryService.applyAdjustment({
        userId: leave.userId,
        type: "DEDUCTION",
        amount: days,
        source: "DAY_OFF",
        sourceId: leave.id,
        reason: DAY_OFF_LINE_LABEL,
        ...periodOf(month),
    }, tx)
    return { type: "SALARY_ADJUSTMENT", id: adjustment.id }
}

/** What an act took out of salary, for its audit entry: each month's days, and the deductions written. */
export type LeaveShares<Days> = { salaryDays: Record<string, Days>; links: { type: string; id: string }[] }

/** Takes the days approved out of the salary of the months the leave falls in, shared by its work days in each. */
export async function deductLeave(tx: Tx, leave: Leave, days: number): Promise<LeaveShares<number>> {
    checkDays(days, 0.01)
    const dates = countedDates(iso(leave.date), leave.endDate ? iso(leave.endDate) : null)
    const open = await lockAndReadOpen(tx, leave.user.companyId, dates)
    const monthOf = await monthReader(tx, leave.user.companyId, dates)
    const deductedIn = (d: string) => (open && monthOf(d) < open ? open : monthOf(d))
    const taken: LeaveShares<number> = { salaryDays: {}, links: [] }
    for (const share of splitByMonth(days, dates, deductedIn)) {
        taken.links.push(await deduct(tx, leave, share.month, share.days))
        taken.salaryDays[share.month] = share.days
    }
    return taken
}

/**
 * Changes the days leave took out of salary to a new total, shared over its
 * months again. What an approved month deducted stays, so the difference is
 * the open months', and fewer days than that is refused. A month's part
 * undone by hand on the Salary tab stays undone; all of it undone, there's
 * nothing to change. Leave a final settlement took some of is refused: what
 * it took is on its statement, by the days as they were.
 */
export async function changeLeaveDeduction(tx: Tx, leave: Leave, days: number): Promise<LeaveShares<{ from: number; to: number }>> {
    checkDays(days, 0)
    const moved: LeaveShares<{ from: number; to: number }> = { salaryDays: {}, links: [] }
    const where = { userId: leave.userId, source: "DAY_OFF", sourceId: leave.id }
    const dates = countedDates(iso(leave.date), leave.endDate ? iso(leave.endDate) : null)
    const before = await tx.salaryAdjustment.findMany({ where, select: { year: true, month: true } })
    const open = await lockAndReadOpen(tx, leave.user.companyId, dates, before.map(keyOf))
    const monthOf = await monthReader(tx, leave.user.companyId, dates)

    // Read again holding the locks undoing one takes.
    const rows = await tx.salaryAdjustment.findMany({
        where,
        orderBy: [{ year: "asc" }, { month: "asc" }, { createdAt: "asc" }],
        select: { id: true, year: true, month: true, amount: true, status: true, createdAt: true },
    })
    const active = rows.filter(r => r.status === "ACTIVE")
    if (active.length === 0) return moved
    const settlements = (await settlementsOf(tx, [leave.userId])).get(leave.userId) ?? []
    if (settlements.some(s => iso(leave.date) <= s.lastDay && active.some(r => r.createdAt <= s.madeAt))) throw new Error("LEAVE_SETTLED")
    const closed = active.filter(r => open && keyOf(r) < open)
    const live = active.filter(r => !closed.includes(r))
    const undone = rows.filter(r => r.status !== "ACTIVE")
    const sum = (list: typeof rows) => list.reduce((total, r) => total + Number(r.amount), 0)

    const taken = round(sum(closed))
    if (days < taken) throw new Error("MONTH_CLOSED")
    const rest = Math.max(0, round(days - taken - sum(undone)))

    // The days still to share: not those of a month that's settled, by its approved payroll or by hand.
    const liveIn = new Set(live.map(keyOf))
    const settled = new Set([...closed, ...undone].map(keyOf).filter(m => !liveIn.has(m)))
    const deductedIn = (d: string) => (open && monthOf(d) < open ? open : monthOf(d))
    const toShare = dates.filter(d => !settled.has(monthOf(d)) && !settled.has(deductedIn(d)))
    const fallback = live.length > 0 ? keyOf(live[0]) : open!
    const shares = toShare.length > 0 ? splitByMonth(rest, toShare, deductedIn) : [{ month: fallback, days: rest }]
    const wanted = new Map(shares.map(s => [s.month, s.days]))

    for (const month of [...new Set([...liveIn, ...wanted.keys()])].sort()) {
        const theirs = live.filter(r => keyOf(r) === month)
        const want = wanted.get(month) ?? 0
        if (theirs.length === 0) {
            if (want > 0) {
                moved.links.push(await deduct(tx, leave, month, want))
                moved.salaryDays[month] = { from: 0, to: want }
            }
            continue
        }
        for (const [i, row] of theirs.entries()) {
            const amount = i === 0 ? want : 0
            if (Number(row.amount) === amount) continue
            await tx.salaryAdjustment.update({ where: { id: row.id }, data: { amount } })
            moved.links.push({ type: "SALARY_ADJUSTMENT", id: row.id })
        }
        // The month's running total moves by what its rows did.
        const change = round(want - sum(theirs))
        if (change !== 0) {
            await tx.salaryRecord.updateMany({ where: { userId: leave.userId, ...periodOf(month) }, data: { deductions: { increment: change } } })
            moved.salaryDays[month] = { from: round(sum(theirs)), to: want }
        }
    }
    return moved
}

/** The leave requests these adjustments or payslip lines came from. */
export const leaveRefs = (rows: readonly { source: string; sourceId?: string | null }[]): string[] =>
    [...new Set(rows.filter(r => r.source === "DAY_OFF" && r.sourceId).map(r => r.sourceId!))]

/** The leave requests asked for, and which of its days each month's deduction is for. */
async function readLeave(db: Tx | typeof prisma, requestIds: readonly string[]) {
    const [requests, rows] = await Promise.all([
        db.dayOffRequest.findMany({
            where: { id: { in: [...requestIds] } },
            select: { id: true, userId: true, date: true, endDate: true, user: { select: { companyId: true } } },
        }),
        db.salaryAdjustment.findMany({
            where: { source: "DAY_OFF", sourceId: { in: [...requestIds] } },
            select: { sourceId: true, year: true, month: true, createdAt: true },
        }),
    ])
    const daysOf = new Map(requests.map(r => [r.id, allDates(iso(r.date), r.endDate ? iso(r.endDate) : null)]))
    const readers = new Map<string | null, (date: string) => string>()
    for (const companyId of new Set(requests.map(r => r.user.companyId))) {
        const dates = [...new Set(requests.filter(r => r.user.companyId === companyId).flatMap(r => daysOf.get(r.id)!))]
        readers.set(companyId, await monthReader(db, companyId, dates))
    }
    const datesOf = new Map<string, string[]>()
    for (const r of requests) {
        const deductedIn = rows.filter(a => a.sourceId === r.id).map(keyOf)
        for (const [month, days] of datesByDeduction(daysOf.get(r.id)!, readers.get(r.user.companyId)!, deductedIn)) {
            // Days added after its months were approved are deducted in a later one, with no day of its own: for all of it.
            datesOf.set(`${r.id}:${month}`, days.length > 0 ? days : daysOf.get(r.id)!)
        }
    }
    return { requests: new Map(requests.map(r => [r.id, r])), rows, datesOf }
}

const spanOf = (dates: readonly string[]): LeaveSpan | null => (dates.length > 0 ? { from: dates[0], to: dates[dates.length - 1] } : null)

/** Which days of its leave a month's deduction is for, by the request it came from; null where that's gone. */
export type LeaveSpanReader = (requestId: string | null | undefined, year: number, month: number) => LeaveSpan | null

/**
 * Reads which days of leave each month's deduction is for, so the Salary tab
 * says them in place of the request's id. Asks nothing where there's none.
 */
export async function leaveSpans(db: Tx | typeof prisma, requestIds: readonly string[]): Promise<LeaveSpanReader> {
    if (requestIds.length === 0) return () => null
    const { datesOf } = await readLeave(db, requestIds)
    return (requestId, year, month) => spanOf((requestId && datesOf.get(`${requestId}:${monthKeyOf(year, month)}`)) || [])
}

/** A deduction for leave, and how many of its days are really taken, with which they are. */
type LeaveRow = { sourceId?: string | null; year: number; month: number; amount: number }
export type LeaveTakenReader = (row: LeaveRow, endsAt?: Date) => { days: number; leave: LeaveSpan | null }

/**
 * Reads how much of each deduction for leave its month takes
 * (LATER_CHANGES_PLAN.md §7.70): only its days while they're employed, as the
 * salary pays only those. A contract that ends during leave leaves out the
 * days after it, and someone taken back on has them from the day they're
 * back. Nor the days a final settlement already took from a month after its
 * own, or a suspension took out of pay (§7.69), or they'd be taken twice.
 *
 * The deduction itself stays as it was approved, so nothing has to be put
 * back when someone's taken back on. `endsAt` is a contract's end not
 * recorded yet, which a settlement is worked out for; `asOf` reads it as it
 * was then, for a payslip already approved.
 */
export async function leaveTaken(db: Tx | typeof prisma, requestIds: readonly string[], asOf?: Date | null): Promise<LeaveTakenReader> {
    if (requestIds.length === 0) return row => ({ days: row.amount, leave: null })
    const { requests, rows, datesOf } = await readLeave(db, requestIds)
    const userIds = [...new Set([...requests.values()].map(r => r.userId))]
    const [events, settlements] = await Promise.all([
        db.employmentEvent.findMany({ where: { userId: { in: userIds } }, select: { userId: true, type: true, effectiveFrom: true, deductSuspension: true, createdAt: true } }),
        settlementsOf(db, userIds, asOf),
    ])
    const zones = new Map<string | null, string>()
    for (const companyId of new Set([...requests.values()].map(r => r.user.companyId))) zones.set(companyId, await filterTimeZone(companyId, db))

    return (row, endsAt) => {
        const month = keyOf(row)
        const request = row.sourceId ? requests.get(row.sourceId) : undefined
        const dates = request && datesOf.get(`${request.id}:${month}`)
        if (!request || !dates) return { days: row.amount, leave: null }

        const theirs: EmploymentEventRow[] = events
            .filter(e => e.userId === request.userId && !(asOf && e.createdAt > asOf))
            .map(e => ({ type: e.type as EmploymentEventType, effectiveFrom: e.effectiveFrom, deductSuspension: e.deductSuspension, createdAt: e.createdAt }))
        // Dated to win any tie, as the settlement's own calculation dates it (previewSettlement).
        if (endsAt) theirs.push({ type: "CONTRACT_ENDED", effectiveFrom: endsAt, createdAt: new Date(8.64e15) })
        const zone = zones.get(request.user.companyId)!
        const employed = employedDateReader(theirs, zone)
        // Nothing after the end it's worked out for, whatever is recorded later: an end dated back before someone
        // was taken back on settles only the days before it.
        const lastDay = endsAt && calendarDateStr(new Date(endsAt.getTime() - 1), zone)
        // One approved after a settlement was made wasn't in it.
        const madeAt = rows.filter(a => a.sourceId === request.id && keyOf(a) === month).map(a => a.createdAt).sort((a, b) => a.getTime() - b.getTime())[0]
        const settledTo = (settlements.get(request.userId) ?? [])
            .filter(s => s.month < month && (!madeAt || madeAt <= s.madeAt)).map(s => s.lastDay).sort().pop()
        const suspended = deductedDateReader(theirs, zone)
        const takes = (d: string) => employed(d) && !(lastDay && d > lastDay) && !(settledTo && d <= settledTo) && !suspended(d)
        return { days: daysOn(row.amount, dates, takes), leave: spanOf(dates.filter(takes)) }
    }
}

/**
 * Leave a final settlement takes from the months after the leaving one
 * (LATER_CHANGES_PLAN.md §7.68): the days up to the last working day of
 * what's deducted there, as a month someone has left by has no payslip to
 * take them. One a payslip already paid took stays as it was.
 */
export async function leaveDeductedLater(db: Tx | typeof prisma, userId: string, year: number, month: number, endsAt: Date): Promise<{ days: number; leave: LeaveSpan }[]> {
    const later = await db.salaryAdjustment.findMany({
        where: { userId, source: "DAY_OFF", status: "ACTIVE", OR: [{ year: { gt: year } }, { year, month: { gt: month } }] },
        orderBy: [{ year: "asc" }, { month: "asc" }, { createdAt: "asc" }],
        select: { source: true, sourceId: true, year: true, month: true, amount: true },
    })
    if (later.length === 0) return []
    const paid = new Set((await db.payslip.findMany({
        where: { userId, excluded: false, payrollRun: { status: { in: ["APPROVED", "PAID"] }, OR: later.map(r => periodOf(keyOf(r))) } },
        select: { payrollRun: { select: { year: true, month: true } } },
    })).map(p => keyOf(p.payrollRun)))
    const taken = await leaveTaken(db, leaveRefs(later))
    const out: { days: number; leave: LeaveSpan }[] = []
    for (const row of later) {
        if (paid.has(keyOf(row))) continue
        const { days, leave } = taken({ ...row, amount: Number(row.amount) }, endsAt)
        if (leave && days > 0) out.push({ days, leave })
    }
    return out
}
