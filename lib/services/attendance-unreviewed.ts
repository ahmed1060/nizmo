import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { toDateString } from "@/lib/attendance/calendar"

/**
 * Lateness and early leave that count, and absences, that nobody has excused
 * or accepted (ATTENDANCE_PLAN.md §13.1): what attendance's Exceptions lists,
 * what "Deduct all per policy" takes, and what a month's payroll waits on
 * (LATER_CHANGES_PLAN.md §7.85), by one rule.
 */

type Db = Prisma.TransactionClient | typeof prisma

const counted = (rule: "lateness" | "earlyLeave"): Prisma.AttendanceDayWhereInput =>
    ({ OR: ["FREE_OCCURRENCE", "CHARGED", "ESCALATED", "CAPPED"].map(note => ({ breakdown: { path: [rule, "note"], equals: note } })) })

/** Which days are each, before leaving out those decided. An absence with no scan: a day with one, marked absent, is decided (PR 275). */
export const UNREVIEWED = {
    LATENESS: { status: "PRESENT", lateMinutes: { gt: 0 }, ...counted("lateness") },
    EARLY_LEAVE: { status: "PRESENT", earlyLeaveMinutes: { gt: 0 }, ...counted("earlyLeave") },
    ABSENCE: { status: "ABSENT", punchCount: 0 },
} satisfies Record<string, Prisma.AttendanceDayWhereInput>

export type UnreviewedSubject = keyof typeof UNREVIEWED
export type UnreviewedDay = { subject: UnreviewedSubject; userId: string; date: string }

/**
 * Those of these days nobody decided, by date. Not one a payroll or a final
 * settlement paid: nothing decides it any more. `people` narrows whose they are.
 */
export async function unreviewedDays(
    db: Db, companyId: string, period: { from: string; to: string },
    people: { userId?: string | { in: string[] }; user?: Prisma.UserWhereInput } = {},
): Promise<UnreviewedDay[]> {
    const where = { companyId, date: { gte: new Date(`${period.from}T00:00:00Z`), lte: new Date(`${period.to}T00:00:00Z`) }, ...people }
    const out: UnreviewedDay[] = []
    // One after another: this also runs inside approval's transaction, on its one connection.
    for (const subject of Object.keys(UNREVIEWED) as UnreviewedSubject[]) {
        const days = await db.attendanceDay.findMany({
            where: { ...where, lockedByPayrollRunId: null, lockedBySettlementId: null, ...UNREVIEWED[subject] },
            select: { userId: true, date: true },
        })
        out.push(...days.map(d => ({ subject, userId: d.userId, date: toDateString(d.date) })))
    }
    if (out.length === 0) return out
    const decisions = await db.attendanceDayDecision.findMany({
        where: { ...where, subject: { in: Object.keys(UNREVIEWED) as UnreviewedSubject[] } },
        select: { userId: true, date: true, subject: true },
    })
    const decided = new Set(decisions.map(d => `${d.userId}:${toDateString(d.date)}:${d.subject}`))
    return out.filter(d => !decided.has(`${d.userId}:${d.date}:${d.subject}`))
        .sort((a, b) => a.date.localeCompare(b.date) || a.userId.localeCompare(b.userId) || a.subject.localeCompare(b.subject))
}
