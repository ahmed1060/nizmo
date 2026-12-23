import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { MAX_DAYS } from "@/lib/adjustment-form"
import { allDates } from "@/lib/day-off-range"
import { countedDates, datesByDeduction, splitByMonth, splitDays, type LeaveSpan } from "@/lib/day-off-months"
import { monthKeyOf, nextMonth } from "@/lib/payroll-period"
import { DAY_OFF_LINE_LABEL } from "@/lib/payslip-line-label"
import { calendarDateStr } from "@/lib/time"
import { addDays } from "@/lib/attendance/calendar"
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
async function afterApproved(tx: Tx, companyId: string): Promise<string | null> {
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

/** The final settlements someone has had, each by its last working day in its company's zone, and when it was made. */
async function settlementsOf(db: Tx | typeof prisma, userId: string): Promise<{ lastDay: string; madeAt: Date }[]> {
    const rows = await db.finalSettlement.findMany({ where: { userId }, select: { companyId: true, lastWorkingDay: true, createdAt: true } })
    return Promise.all(rows.map(async s => ({
        lastDay: calendarDateStr(s.lastWorkingDay, await filterTimeZone(s.companyId, db)),
        madeAt: s.createdAt,
    })))
}

const checkDays = (days: number, least: number) => {
    if (!Number.isFinite(days) || days < least || days > MAX_DAYS) throw new Error("INVALID_ADJUSTMENT_AMOUNT")
}

/** One month's part. Its salary is that month's own, from the salary history: one already changed for January is January's. */
async function deduct(tx: Tx, leave: Pick<Leave, "id" | "userId">, month: string, days: number) {
    const { SalaryService } = await import("./salary.service")
    await SalaryService.applyAdjustment({
        userId: leave.userId,
        type: "DEDUCTION",
        amount: days,
        source: "DAY_OFF",
        sourceId: leave.id,
        reason: DAY_OFF_LINE_LABEL,
        ...periodOf(month),
    }, tx)
}

/** Takes the days approved out of the salary of the months the leave falls in, shared by its work days in each. */
export async function deductLeave(tx: Tx, leave: Leave, days: number): Promise<void> {
    checkDays(days, 0.01)
    const dates = countedDates(iso(leave.date), leave.endDate ? iso(leave.endDate) : null)
    const open = await lockAndReadOpen(tx, leave.user.companyId, dates)
    const monthOf = await monthReader(tx, leave.user.companyId, dates)
    const deductedIn = (d: string) => (open && monthOf(d) < open ? open : monthOf(d))
    for (const share of splitByMonth(days, dates, deductedIn)) await deduct(tx, leave, share.month, share.days)
}

/**
 * Changes the days leave took out of salary to a new total, shared over its
 * months again. What an approved month deducted stays, and so does what a
 * final settlement took in the leaving month, though its payroll may still be
 * open: shared again, someone taken back on would have it deducted twice
 * (Codex review on PR 590). The difference is the other months', and fewer
 * days than that is refused. A month's part undone by hand on the Salary tab
 * stays undone; all of it undone, there's nothing to change.
 */
export async function changeLeaveDeduction(tx: Tx, leave: Leave, days: number): Promise<void> {
    checkDays(days, 0)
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
    if (active.length === 0) return
    // A settlement takes its leaving month's, and moves there what it took of later ones: any made by then,
    // and any of leave begun by the last working day.
    const settlements = await settlementsOf(tx, leave.userId)
    const inSettlement = (r: (typeof rows)[number]) => settlements.some(s =>
        keyOf(r) === s.lastDay.slice(0, 7) && (r.createdAt <= s.madeAt || dates[0] <= s.lastDay))
    const closed = active.filter(r => (open && keyOf(r) < open) || inSettlement(r))
    const live = active.filter(r => !closed.includes(r))
    const undone = rows.filter(r => r.status !== "ACTIVE")
    const sum = (list: typeof rows) => list.reduce((total, r) => total + Number(r.amount), 0)

    const taken = round(sum(closed))
    if (days < taken) throw new Error("MONTH_CLOSED")
    const rest = Math.max(0, round(days - taken - sum(undone)))

    // The days still to share: not those of a month that's settled, by its approved payroll or by hand, nor
    // those up to the last working day of a settlement that took its part.
    const liveIn = new Set(live.map(keyOf))
    const settled = new Set([...closed, ...undone].map(keyOf).filter(m => !liveIn.has(m)))
    const deductedIn = (d: string) => (open && monthOf(d) < open ? open : monthOf(d))
    const taker = settlements.filter(s => closed.some(r => keyOf(r) === s.lastDay.slice(0, 7))).map(s => s.lastDay).sort().pop()
    const toShare = dates.filter(d => !settled.has(monthOf(d)) && !settled.has(deductedIn(d)) && !(taker && d <= taker))
    // With none of them left, the first month that can still take any.
    const next = taker ? keyOf(nextMonth(Number(taker.slice(0, 4)), Number(taker.slice(5, 7)))) : null
    const fallback = live.length > 0 ? keyOf(live[0]) : [open, next].filter((m): m is string => !!m).sort().pop()!
    const shares = toShare.length > 0 ? splitByMonth(rest, toShare, deductedIn) : [{ month: fallback, days: rest }]
    const wanted = new Map(shares.map(s => [s.month, s.days]))

    for (const month of [...new Set([...liveIn, ...wanted.keys()])].sort()) {
        const theirs = live.filter(r => keyOf(r) === month)
        const want = wanted.get(month) ?? 0
        if (theirs.length === 0) {
            if (want > 0) await deduct(tx, leave, month, want)
            continue
        }
        for (const [i, row] of theirs.entries()) {
            const amount = i === 0 ? want : 0
            if (Number(row.amount) !== amount) await tx.salaryAdjustment.update({ where: { id: row.id }, data: { amount } })
        }
        // The month's running total moves by what its rows did.
        const change = round(want - sum(theirs))
        if (change !== 0) await tx.salaryRecord.updateMany({ where: { userId: leave.userId, ...periodOf(month) }, data: { deductions: { increment: change } } })
    }
}

/** The leave requests these adjustments or payslip lines came from. */
export const leaveRefs = (rows: readonly { source: string; sourceId?: string | null }[]): string[] =>
    [...new Set(rows.filter(r => r.source === "DAY_OFF" && r.sourceId).map(r => r.sourceId!))]

/** Which days of its leave a month's deduction is for, by the request it came from; null where that's gone. */
export type LeaveSpanReader = (requestId: string | null | undefined, year: number, month: number) => LeaveSpan | null

/**
 * Reads which days of leave each month's deduction is for, so a payslip line
 * says them in place of the request's id. Asks nothing where there's none.
 */
export async function leaveSpans(db: Tx | typeof prisma, requestIds: readonly string[]): Promise<LeaveSpanReader> {
    if (requestIds.length === 0) return () => null
    const [requests, rows] = await Promise.all([
        db.dayOffRequest.findMany({
            where: { id: { in: [...requestIds] } },
            select: { id: true, date: true, endDate: true, user: { select: { companyId: true } } },
        }),
        db.salaryAdjustment.findMany({
            where: { source: "DAY_OFF", sourceId: { in: [...requestIds] } },
            select: { sourceId: true, year: true, month: true },
        }),
    ])
    const daysOf = new Map(requests.map(r => [r.id, allDates(iso(r.date), r.endDate ? iso(r.endDate) : null)]))
    const readers = new Map<string | null, (date: string) => string>()
    for (const companyId of new Set(requests.map(r => r.user.companyId))) {
        const dates = [...new Set(requests.filter(r => r.user.companyId === companyId).flatMap(r => daysOf.get(r.id)!))]
        readers.set(companyId, await monthReader(db, companyId, dates))
    }
    const spans = new Map<string, LeaveSpan>()
    for (const r of requests) {
        const deductedIn = rows.filter(a => a.sourceId === r.id).map(keyOf)
        for (const [month, days] of datesByDeduction(daysOf.get(r.id)!, readers.get(r.user.companyId)!, deductedIn)) {
            // Days added after its months were approved are deducted in a later one, with no day of its own: for all of it.
            const its = days.length > 0 ? days : daysOf.get(r.id)!
            spans.set(`${r.id}:${month}`, { from: its[0], to: its[its.length - 1] })
        }
    }
    return (requestId, year, month) => (requestId ? spans.get(`${requestId}:${monthKeyOf(year, month)}`) ?? null : null)
}

/** A later month's leave deduction, and the part of it for days up to the last working day. */
type DeductedLater = { days: number; leave: LeaveSpan; row: { id: string; sourceId: string; year: number; month: number; amount: number } }

/**
 * Leave a final settlement takes from the months after the leaving one
 * (LATER_CHANGES_PLAN.md §7.68): of what's deducted there, the part for days
 * up to the last working day. A month someone has left by has no payslip to
 * take it. One a payslip already paid took stays as it was.
 */
export async function leaveDeductedLater(db: Tx | typeof prisma, userId: string, year: number, month: number, lastDay: string): Promise<DeductedLater[]> {
    const later = await db.salaryAdjustment.findMany({
        where: { userId, source: "DAY_OFF", status: "ACTIVE", OR: [{ year: { gt: year } }, { year, month: { gt: month } }] },
        orderBy: [{ year: "asc" }, { month: "asc" }, { createdAt: "asc" }],
        select: { id: true, source: true, sourceId: true, year: true, month: true, amount: true },
    })
    if (later.length === 0) return []
    const paid = new Set((await db.payslip.findMany({
        where: { userId, excluded: false, payrollRun: { status: { in: ["APPROVED", "PAID"] }, OR: later.map(r => periodOf(keyOf(r))) } },
        select: { payrollRun: { select: { year: true, month: true } } },
    })).map(p => keyOf(p.payrollRun)))
    const spanOf = await leaveSpans(db, leaveRefs(later))
    // Taken back on and leaving again: the days up to the last time were that settlement's.
    const before = (await settlementsOf(db, userId)).map(s => s.lastDay).filter(d => d < lastDay).sort().pop()
    const out: DeductedLater[] = []
    for (const { id, sourceId, amount, ...period } of later) {
        const leave = spanOf(sourceId, period.year, period.month)
        if (!sourceId || !leave || paid.has(keyOf(period)) || leave.from > lastDay) continue
        const from = before && leave.from <= before && leave.to > before ? addDays(before, 1) : leave.from
        const dates = countedDates(from, leave.to)
        const [days] = splitDays(Number(amount), [dates.filter(d => d <= lastDay).length, dates.filter(d => d > lastDay).length])
        if (days > 0) out.push({
            days, leave: { from, to: leave.to < lastDay ? leave.to : lastDay },
            row: { id, sourceId, year: period.year, month: period.month, amount: Number(amount) },
        })
    }
    return out
}

/**
 * Moves what a final settlement took of a later month's leave to the leaving
 * month, which it's deducted in now: left where it was, someone taken back on
 * in that month would have it deducted again (Codex review on PR 590).
 */
export async function moveLeaveDeductedLater(tx: Tx, companyId: string, userId: string, year: number, month: number, lastDay: string): Promise<void> {
    const months = (await leaveDeductedLater(tx, userId, year, month, lastDay)).map(t => keyOf(t.row))
    if (months.length === 0) return
    await lockMonths(tx, companyId, months)
    for (const { row, days } of await leaveDeductedLater(tx, userId, year, month, lastDay)) {
        const rest = round(row.amount - days)
        if (rest > 0) {
            await tx.salaryRecord.updateMany({ where: { userId, year: row.year, month: row.month }, data: { deductions: { increment: -days } } })
            await tx.salaryAdjustment.update({ where: { id: row.id }, data: { amount: rest } })
            await deduct(tx, { id: row.sourceId, userId }, monthKeyOf(year, month), days)
            continue
        }
        // All of it: the same row, in the month it's taken in.
        const { SalaryService } = await import("./salary.service")
        await SalaryService.moveDeduction({ id: row.id, userId, days, from: row, to: { year, month } }, tx)
    }
}
