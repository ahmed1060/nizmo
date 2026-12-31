import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { toDateString } from "@/lib/attendance/calendar"
import { stillLeft } from "@/lib/day-off-carry"
import { creditFor } from "@/lib/day-off-credit"
import { companyHasModule } from "./company-package"
import { moveCredit } from "./day-off-credit.service"
import { changeLeaveDeduction, holdLeaveMonths } from "./day-off-salary"

/**
 * What an absent day's leave is on Exceptions (ATTENDANCE_PLAN.md §13.1,
 * mark-leave): what can be recorded or approved for one that waits, what a
 * decided one became, and taking it back. Turning the day into leave is
 * lib/services/attendance-absence-leave.service.ts's.
 *
 * An absence turned into leave is two records written together: the decision
 * on the absence, which keeps why and takes it off the list, and an approved
 * day off with the same id, which the engine reads as leave. The shared id is
 * what tells it from an absence only excused.
 */

const midnight = (date: string) => new Date(`${date}T00:00:00.000Z`)

/** Leave waiting or approved on a day, as asking for leave finds what overlaps it. */
export const leaveOver = (userId: string, date: string) => ({
    userId,
    status: { in: ["PENDING", "APPROVED"] },
    OR: [
        { date: { lte: midnight(date) }, endDate: { gte: midnight(date) } },
        { date: midnight(date), endDate: null },
    ],
})

export type LeaveOffer = {
    /** What they've left, in days, in the year the leave is in: a closed year's own, for a day of it (LATER_CHANGES_PLAN.md §7.81). */
    credit: number
    /** Leave they asked for themselves that covers the day and still waits: decided, rather than recorded beside it. */
    asked: { id: string; type: string; from: string; to: string; reason: string | null } | null
}

/** By row, what leave each of these absent days can become; none in a company whose package has no leave. */
export async function leaveOffers(companyId: string, rows: readonly { id: string; userId: string; date: string }[]): Promise<Map<string, LeaveOffer>> {
    if (rows.length === 0 || !(await companyHasModule(companyId, "DAY_OFF"))) return new Map()
    const userIds = [...new Set(rows.map(r => r.userId))]
    const dates = rows.map(r => r.date).sort()
    const [people, waiting] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: userIds }, companyId }, select: { id: true, dayOffCredit: true, dayOffCreditSnapshots: { select: { year: true, remainingCredit: true, carriedDays: true } } } }),
        prisma.dayOffRequest.findMany({
            where: {
                userId: { in: userIds }, status: "PENDING", date: { lte: midnight(dates[dates.length - 1]) },
                OR: [{ endDate: { gte: midnight(dates[0]) } }, { endDate: null, date: { gte: midnight(dates[0]) } }],
            },
            orderBy: { createdAt: "asc" },
            select: { id: true, userId: true, type: true, date: true, endDate: true, reason: true },
        }),
    ])
    const leftOf = new Map(people.map(p => [p.id, { balance: Number(p.dayOffCredit), closed: new Map(p.dayOffCreditSnapshots.map(s => [s.year, stillLeft(s)])) }]))
    const asked = waiting.map(w => ({ userId: w.userId, id: w.id, type: w.type as string, from: toDateString(w.date), to: toDateString(w.endDate ?? w.date), reason: w.reason }))
    return new Map(rows.flatMap((r): [string, LeaveOffer][] => {
        const left = leftOf.get(r.userId)
        if (!left) return []
        const theirs = asked.find(a => a.userId === r.userId && a.from <= r.date && a.to >= r.date)
        const credit = creditFor(theirs ? { date: theirs.from, endDate: theirs.to } : { date: r.date }, left)
        return [[r.id, { credit, asked: theirs ? { id: theirs.id, type: theirs.type, from: theirs.from, to: theirs.to, reason: theirs.reason } : null }]]
    }))
}

/** What was recorded, as its days are now: approved leave's can be changed from Requests. */
export type LeaveRecorded = { type: string; days: number; from: "CREDIT" | "SALARY" }

/** Which of these decisions on an absence turned it into leave, and into which. */
export async function leavesRecorded(decisionIds: readonly string[]): Promise<Map<string, LeaveRecorded>> {
    if (decisionIds.length === 0) return new Map()
    const rows = await prisma.dayOffRequest.findMany({
        where: { id: { in: [...decisionIds] }, status: "APPROVED" },
        select: { id: true, type: true, daysDeducted: true, deductionType: true },
    })
    return new Map(rows.map(r => [r.id, { type: r.type as string, days: Number(r.daysDeducted ?? 0), from: r.deductionType === "SALARY" ? "SALARY" : "CREDIT" }]))
}

/**
 * Takes back the leave a decision recorded, with what it took: null where it
 * recorded none. The month's locks, the request, then the person, in the
 * order every change to leave takes them (day-off.service.ts).
 */
export async function undoAbsenceLeave(tx: Prisma.TransactionClient, decision: { id: string; userId: string }) {
    const select = {
        id: true, userId: true, type: true, date: true, endDate: true, status: true, daysDeducted: true, deductionType: true,
        user: { select: { companyId: true } },
    } as const
    const first = await tx.dayOffRequest.findUnique({ where: { id: decision.id }, select })
    if (!first || first.userId !== decision.userId) return null
    if (first.deductionType === "SALARY") await holdLeaveMonths(tx, first)
    await tx.$queryRaw`SELECT id FROM "DayOffRequest" WHERE id = ${decision.id} FOR UPDATE`
    // Its days as they are now: they may have been changed while this waited.
    const leave = await tx.dayOffRequest.findUnique({ where: { id: decision.id }, select })
    if (!leave) return null
    const days = leave.status === "APPROVED" ? Number(leave.daysDeducted ?? 0) : 0
    let links: { type: string; id: string }[] | undefined
    if (days > 0 && leave.deductionType === "SALARY") {
        // Days a payroll or a final settlement already took stay taken, so the leave does.
        links = (await changeLeaveDeduction(tx, leave, 0).catch((e: Error) => {
            throw e.message === "MONTH_CLOSED" || e.message === "LEAVE_SETTLED" ? new Error("PAYROLL_MONTH_LOCKED") : e
        })).links
    } else if (days > 0 && !await moveCredit(tx, leave, days, 0)) {
        // Back to the credit of the year the day is in, closed since or not; giving back is never short.
        throw new Error("INSUFFICIENT_CREDIT")
    }
    await tx.dayOffRequest.delete({ where: { id: decision.id } })
    return { type: leave.type as string, daysToDeduct: days, deductionType: leave.deductionType, links }
}
