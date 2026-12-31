import { prisma } from "@/lib/prisma"
import { isDateString } from "@/lib/attendance/calendar"
import type { AskedDayOffType } from "@/lib/day-off-types"
import { optional } from "@/lib/notice"
import { leaveOver } from "./attendance-absence-leave"
import { actorOf, openMonth } from "./attendance-exception.service"
import { LOCK_WAIT, lockPersonDates } from "./attendance-lock"
import { recomputeAfter } from "./attendance-recompute"
import { AuditLogService } from "./audit-log.service"
import { deductLeave } from "./day-off-salary"
import { missionOver } from "./mission-request.service"
import { NotificationService } from "./notification.service"

/**
 * An absent day turned into leave from Exceptions (ATTENDANCE_PLAN.md §13.1,
 * mark-leave), for someone who was on leave and didn't record it. Access is
 * the route's: it takes both correcting their attendance and approving their
 * leave.
 */

export type AbsenceLeaveInput = {
    userId: string
    /** The absent day, "YYYY-MM-DD". */
    date: string
    type: AskedDayOffType
    /** The days to take, 0 for none, from the balance or the salary. */
    days: number
    from: "CREDIT" | "SALARY"
    reason: string
}

function fail(code: string): never {
    throw new Error(code)
}

export class AttendanceAbsenceLeaveService {
    /**
     * Records the day as approved leave and the absence as decided, under one
     * id, and takes its days. Undone as any decision is, on Decided
     * (AttendanceExceptionService.withdraw).
     */
    static async mark(companyId: string, input: AbsenceLeaveInput, actorId: string) {
        if (!isDateString(input.date)) fail("INVALID_DATE")
        if (input.userId === actorId) fail("CANNOT_CORRECT_OWN")
        const reason = input.reason.trim() || fail("REASON_REQUIRED")
        const { userId, type, days } = input
        const date = new Date(`${input.date}T00:00:00.000Z`)
        // Nothing taken is taken from nowhere: kept as leave with none is, from the balance.
        const from = days > 0 ? input.from : "CREDIT"
        const id = await prisma.$transaction(async tx => {
            const person = await tx.user.findFirst({ where: { id: userId, companyId, status: { not: "DELETED" } }, select: { id: true } })
            if (!person) fail("USER_NOT_FOUND")
            // Their dates, then the month, as asking for leave takes them: nothing overlapping comes in meanwhile.
            await lockPersonDates(tx, userId)
            await openMonth(tx, companyId, input.date, userId)
            const [day, decided] = await Promise.all([
                tx.attendanceDay.findUnique({ where: { companyId_userId_date: { companyId, userId, date } }, select: { status: true, punchCount: true } }),
                tx.attendanceDayDecision.findUnique({ where: { userId_date_subject: { userId, date, subject: "ABSENCE" } }, select: { id: true } }),
            ])
            // Only an absence that's on the list: with no scan, and not decided yet.
            if (decided || day?.status !== "ABSENT" || day.punchCount > 0) fail("NOTHING_TO_DECIDE")
            if (await tx.dayOffRequest.findFirst({ where: leaveOver(userId, input.date), select: { id: true } })) fail("DAY_HAS_LEAVE_REQUEST")
            if (await tx.missionRequest.findFirst({ where: missionOver(userId, input.date, input.date), select: { id: true } })) fail("DAY_OFF_OVERLAPS_MISSION")

            const decision = await tx.attendanceDayDecision.create({
                data: { companyId, userId, date, subject: "ABSENCE", outcome: "EXCUSED", reason, decidedById: actorId },
            })
            await tx.dayOffRequest.create({
                data: { id: decision.id, userId, type, status: "APPROVED", reason, date, daysDeducted: days, deductionType: from },
            })
            const taken = days > 0 && from === "SALARY"
                ? await deductLeave(tx, { id: decision.id, userId, date, endDate: null, user: { companyId } }, days)
                : null
            if (days > 0 && from === "CREDIT") {
                // Only while the balance covers them, whatever the page showed.
                const { count } = await tx.user.updateMany({ where: { id: userId, dayOffCredit: { gte: days } }, data: { dayOffCredit: { decrement: days } } })
                if (count === 0) fail("INSUFFICIENT_CREDIT")
            }
            await AuditLogService.log("DECIDE_ATTENDANCE_DAY", "ATTENDANCE_DAY_DECISION", decision.id, {
                tx, ...(await actorOf(tx, actorId)),
                links: [{ type: "DAY_OFF_REQUEST", id: decision.id }, ...(taken?.links ?? [])],
                details: {
                    companyId, userId, date: input.date, subject: "ABSENCE", outcome: "LEAVE", reason,
                    type, daysToDeduct: days, deductionType: from, ...(taken && { salaryDays: taken.salaryDays }),
                },
            })
            await NotificationService.notify(userId, "DAY_OFF_RESULT", {
                key: "notice_dayoff_marked",
                params: {
                    date: { date: date.toISOString() },
                    type: { key: `notice_dayoff_type_${type}` },
                    salary: optional("notice_dayoff_from_salary", {}, days > 0 && from === "SALARY"),
                },
            }, decision.id, tx)
            return decision.id
        }, LOCK_WAIT)
        // Approved leave turns the day from an absence into leave (ATTENDANCE_PLAN.md §6.5).
        await recomputeAfter(companyId, input.date, [userId])
        return { id, date: input.date }
    }
}
