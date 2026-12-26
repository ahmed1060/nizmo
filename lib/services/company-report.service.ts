import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDays, companyWeekOn } from "@/lib/attendance/calendar"
import { noticesOf, REPORT_NOTICE } from "@/lib/company-report-notice"
import { reportsDue, type DueReport, type ReportKind } from "@/lib/company-reports"
import { calendarDateStr } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { AttendancePolicyService } from "./attendance-policy.service"
import { PayrollPeriodService } from "./payroll-period.service"

/**
 * Company reports, the base (LATER_CHANGES_PLAN.md §7.73, PR 2): which are due
 * for a company, who gets them, and each person's copy: that it went out, and
 * whether they've opened it. What a report says is in
 * company-report-week.service.ts, and sending it in company-report-send.service.ts.
 */

/** How long a copy is kept: it says only who was sent which report, and when. */
const COPY_DAYS = 90

/** A date as the database keeps a DATE: midnight UTC. */
const dateOnly = (date: string) => new Date(`${date}T00:00:00Z`)

export class CompanyReportService {
    /** The reports due for a company today, in its own time zone. */
    static async due(companyId: string, now = new Date()): Promise<DueReport[]> {
        const { timezone } = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } })
        const today = calendarDateStr(now, resolveTimeZone(timezone))
        // From the start of the month, or of the week where that was before it.
        const from = [`${today.slice(0, 7)}-01`, addDays(today, -6)].sort()[0]
        const [versions, isDayOff] = await Promise.all([
            AttendancePolicyService.versions(companyId),
            PayrollPeriodService.dayOff(prisma, companyId, from, today),
        ])
        const weeks = versions.map(v => ({ effectiveFrom: v.effectiveFrom, workWeek: v.body.workWeek }))
        return reportsDue(today, date => companyWeekOn(weeks, date), isDayOff)
    }

    /**
     * Who gets a company's reports: every owner of it now who can sign in,
     * and where there's none, its Admins, less anyone only acting as one. No
     * one while its switch is off.
     */
    static async readers(companyId: string): Promise<string[]> {
        const people = await prisma.user.findMany({
            where: { companyId, company: { companyReportsOn: true }, role: "ADMIN", status: { notIn: ["SUSPENDED", "DELETED", "ARCHIVED"] } },
            select: { id: true, actingUntil: true, ownerPeriods: { where: { endsAt: null }, select: { id: true } } },
            orderBy: { id: "asc" },
        })
        const owners = people.filter(p => p.ownerPeriods.length > 0)
        return (owners.length ? owners : people.filter(p => p.actingUntil === null)).map(p => p.id)
    }

    /** Whether this person is one of them, for the button on Home and what it opens. */
    static async reads(user: { id?: string | null; role?: string | null; companyId?: string | null }): Promise<boolean> {
        // The Super Admin gets no company's, and nobody but an Admin is ever one.
        if (user.role !== "ADMIN" || !user.id || !user.companyId) return false
        return (await this.readers(user.companyId)).includes(user.id)
    }

    /** Whether this person's reports are emailed to them. */
    static async emails(userId: string): Promise<boolean> {
        return (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { companyReportEmails: true } })).companyReportEmails
    }

    /** One's own switch for that, which leaves the button on Home as it is. */
    static async setEmails(userId: string, on: boolean): Promise<void> {
        await prisma.user.update({ where: { id: userId }, data: { companyReportEmails: on } })
    }

    /** This person's copy of a report, or null before it's put out to them. */
    static async copyOf(companyId: string, userId: string, kind: ReportKind, periodStart: string) {
        return prisma.companyReportCopy.findUnique({
            where: { companyId_userId_kind_periodStart: { companyId, userId, kind, periodStart: dateOnly(periodStart) } },
            select: { id: true, emailClaimedAt: true },
        })
    }

    /**
     * Puts these reports out to someone, once each, and says which were new to
     * them: a second run's are none. They go in one statement, in the order
     * given, so of two runs at once the second waits for the first and finds
     * them all there: a week's and a month's are never shared between the two.
     */
    static async putOut(companyId: string, userId: string, reports: readonly { kind: ReportKind; periodStart: string }[], db: Prisma.TransactionClient = prisma): Promise<ReportKind[]> {
        const added = await db.companyReportCopy.createManyAndReturn({
            data: reports.map(({ kind, periodStart }) => ({ companyId, userId, kind, periodStart: dateOnly(periodStart) })),
            skipDuplicates: true,
            select: { kind: true },
        })
        return added.map(copy => copy.kind)
    }

    /**
     * Takes a copy to email. True for one caller only, before anything is
     * sent, so two runs at once send one email. A run that stops before it
     * knows whether the email went leaves it taken, and it isn't sent again.
     */
    static async claimEmail(copyId: string): Promise<boolean> {
        const { count } = await prisma.companyReportCopy.updateMany({ where: { id: copyId, emailClaimedAt: null }, data: { emailClaimedAt: new Date() } })
        return count === 1
    }

    /** What came of it: sent, or refused outright, which leaves it for the second chance. */
    static async emailSettled(copyId: string, sent: boolean): Promise<void> {
        await prisma.companyReportCopy.updateMany({ where: { id: copyId, emailedAt: null }, data: sent ? { emailedAt: new Date() } : { emailClaimedAt: null } })
    }

    /** The kinds this person has a report of they haven't opened: the red dot. */
    static async unopened(companyId: string, userId: string): Promise<ReportKind[]> {
        const copies = await prisma.companyReportCopy.findMany({ where: { companyId, userId, openedAt: null }, select: { kind: true }, distinct: ["kind"] })
        return copies.map(c => c.kind)
    }

    /** They opened their reports of a kind: theirs alone, the older ones and the notices about them with it. */
    static async opened(companyId: string, userId: string, kind: ReportKind): Promise<void> {
        await prisma.companyReportCopy.updateMany({ where: { companyId, userId, kind, openedAt: null }, data: { openedAt: new Date() } })
        // Seen, so the bell has nothing new to say of it, nor do their devices.
        await prisma.notification.updateMany({ where: { userId, type: REPORT_NOTICE, messageKey: { in: noticesOf(kind) }, read: false }, data: { read: true } })
    }

    /** Deletes the copies kept for long enough: the nightly job's. */
    static async prune(now = new Date()): Promise<number> {
        const { count } = await prisma.companyReportCopy.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - COPY_DAYS * 86_400_000) } } })
        return count
    }
}
