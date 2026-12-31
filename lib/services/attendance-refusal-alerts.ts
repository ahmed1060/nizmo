import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { calendarDateStr, offsetMsIn } from "@/lib/time"
import { noticeRow } from "@/lib/notice-row"
import { companyParam } from "@/lib/notice-names"
import { nameInArabic } from "@/lib/names"
import { isRise, NOT_A_SIGN, RISE, usualPerDay } from "@/lib/attendance/refusal-rise"
import { AuditLogService } from "./audit-log.service"
import { LOCK_WAIT } from "./attendance-lock"

/**
 * A company's refused check-ins suddenly risen (ATTENDANCE_PLAN.md §13.4):
 * someone is trying to get round the checks, or a release of the app is
 * broken, and a person has to look. It raises a CRITICAL notification for
 * the Super Admins, whose the integrity of the app is (§13.7), red at the top
 * of the bell until one of them marks it reviewed on Check-in review.
 *
 * Looked for as each check-in is refused, so it's told at once. A company
 * has one open at a time: those refused while it's open are added to it, and
 * once it's reviewed only those refused after that count towards the next.
 * The open notice holds when it began and the audit log when it was reviewed,
 * so nothing else is kept.
 */

export const REFUSALS_ALERT = "ATTENDANCE_REFUSALS"
const REVIEWED = "REVIEW_REFUSED_CHECK_INS"

type Tx = Prisma.TransactionClient

/** Where the notice opens; it ends with the company's id, by which it's found again. */
const PAGE = "/dashboard/check-ins?highlight="
const linkFor = (companyId: string) => `${PAGE}${companyId}`
const openOf = (companyId: string) => ({ type: REFUSALS_ALERT, priority: "CRITICAL" as const, read: false, relatedId: linkFor(companyId) })

/** The most people listed, those with the most first. */
const PEOPLE_SHOWN = 100

const wallClock = (at: Date, timeZone: string) => new Date(at.getTime() + offsetMsIn(at, timeZone)).toISOString().slice(0, 19)

/** One person's refused check-ins in a rise. */
export type RefusedPerson = { userId: string; name: string; nameAr: string | null; phone: { model: string | null; platform: string } | null; refused: number; refusedBy: Record<string, number>; lastAt: string }
/** A rise nobody has reviewed yet, its times on the company's clock. */
export type RefusalRise = { companyId: string; name: string; nameAr: string | null; since: string; refused: number; usual: number; people: number; refusedBy: Record<string, number>; byPerson: RefusedPerson[] }

export class RefusalAlerts {
    /** After a check-in of this company's was refused: raises a rise, or brings the one open up to date. */
    static async check(companyId: string, now = new Date()) {
        // Without the lock first: nearly always there are too few to go on.
        const day = { companyId, reason: { not: NOT_A_SIGN }, at: { gt: new Date(now.getTime() - RISE.windowMs) } }
        if (!(await prisma.notification.findFirst({ where: openOf(companyId), select: { id: true } })) && (await prisma.checkInRefusal.count({ where: day })) < RISE.refused) return

        await prisma.$transaction(async tx => {
            await RefusalAlerts.lock(tx, companyId)
            const from = await RefusalAlerts.countedFrom(tx, companyId, now)
            const found = await RefusalAlerts.measure(tx, companyId, from.at)
            if (!found.since || (!from.open && !isRise(found, found.usual))) return
            const company = await tx.company.findUnique({ where: { id: companyId }, select: { name: true, nameAr: true, timezone: true } })
            if (!company) return
            const timeZone = company.timezone
            const row = noticeRow({
                key: "notice_att_refusals_rose",
                params: {
                    // The Super Admin looks after many companies: say which.
                    company: companyParam(company), count: found.refused, usual: Math.round(found.usual),
                    date: { date: calendarDateStr(found.since, timeZone) }, time: { time: wallClock(found.since, timeZone).slice(11, 16) },
                },
            })
            // Those told already have its count now; whoever became a Super Admin since is told.
            const told = await tx.notification.findMany({ where: openOf(companyId), select: { userId: true, superAdminId: true } })
            if (told.length) await tx.notification.updateMany({ where: openOf(companyId), data: row })
            const [admins, users] = [
                await tx.superAdmin.findMany({ select: { id: true } }),
                await tx.user.findMany({ where: { role: "SUPER_ADMIN", status: "ACTIVE" }, select: { id: true } }),
            ]
            const has = new Set(told.map(n => n.superAdminId ?? n.userId))
            const base = { type: REFUSALS_ALERT, priority: "CRITICAL" as const, ...row, relatedId: linkFor(companyId) }
            const data: Prisma.NotificationCreateManyInput[] = [
                ...admins.filter(a => !has.has(a.id)).map(a => ({ ...base, superAdminId: a.id })),
                ...users.filter(u => !has.has(u.id)).map(u => ({ ...base, userId: u.id })),
            ]
            if (data.length) await tx.notification.createMany({ data })
        }, LOCK_WAIT)
    }

    /** Those open now, the newest first, for the Super Admin's Check-in review. */
    static async open(): Promise<RefusalRise[]> {
        const ids = await RefusalAlerts.withOneOpen()
        const companies = new Map((await prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, nameAr: true, timezone: true } })).map(c => [c.id, c]))
        const rises = await Promise.all(ids.map(async id => {
            const company = companies.get(id)
            if (!company) return null
            const from = await RefusalAlerts.countedFrom(prisma, id)
            const found = await RefusalAlerts.measure(prisma, id, from.at)
            if (!found.since) return null
            const timeZone = company.timezone
            const { since, ...counts } = found
            return { companyId: id, name: company.name, nameAr: company.nameAr, ...counts, usual: Math.round(found.usual), since: wallClock(since, timeZone), byPerson: await RefusalAlerts.byPerson(id, from.at, timeZone) }
        }))
        return rises.filter(r => r !== null)
    }

    /** One of the Super Admins has looked into it: it goes for them all. False where another had already. */
    static async review(companyId: string, by: { superAdminId: string } | { userId: string }): Promise<boolean> {
        return prisma.$transaction(async tx => {
            await RefusalAlerts.lock(tx, companyId)
            const from = await RefusalAlerts.countedFrom(tx, companyId)
            if (!from.open) return false
            const { refused, people } = await RefusalAlerts.measure(tx, companyId, from.at)
            await tx.notification.updateMany({ where: openOf(companyId), data: { read: true } })
            await AuditLogService.log(REVIEWED, "COMPANY", companyId, { tx, ...by, companyId, details: { refused, people } })
            return true
        }, LOCK_WAIT)
    }

    /**
     * Those with nothing left to review: refused check-ins go with the person
     * they were of, and with the company. The page has none to show, nor its
     * button, so the notice would stay pinned for good (review on #664).
     */
    static async clearOrphans() {
        for (const companyId of await RefusalAlerts.withOneOpen()) {
            await prisma.$transaction(async tx => {
                await RefusalAlerts.lock(tx, companyId)
                const from = await RefusalAlerts.countedFrom(tx, companyId)
                if (!from.open || (await tx.checkInRefusal.count({ where: { companyId, reason: { not: NOT_A_SIGN }, at: { gt: from.at } } })) > 0) return
                await tx.notification.updateMany({ where: openOf(companyId), data: { read: true } })
            }, LOCK_WAIT)
        }
    }

    /** The companies with a rise nobody has reviewed yet, the newest first. */
    private static async withOneOpen(): Promise<string[]> {
        const notices = await prisma.notification.findMany({ where: { type: REFUSALS_ALERT, priority: "CRITICAL", read: false }, select: { relatedId: true }, orderBy: { createdAt: "desc" } })
        return [...new Set(notices.map(n => n.relatedId!.slice(PAGE.length)))]
    }

    /** One check or review at a time for a company: two refused at once raise it once. */
    private static async lock(tx: Tx, companyId: string) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`refused-check-ins:${companyId}`}, 0))::text`
    }

    /**
     * From when refused check-ins count: the day before the open notice was
     * raised, or before now where none is; and never before the last review.
     */
    private static async countedFrom(db: Tx, companyId: string, now = new Date()): Promise<{ at: Date; open: boolean }> {
        const open = await db.notification.findFirst({ where: openOf(companyId), select: { createdAt: true }, orderBy: { createdAt: "asc" } })
        const from = new Date((open?.createdAt ?? now).getTime() - RISE.windowMs)
        const reviewed = await db.auditLog.findFirst({ where: { entityId: companyId, action: REVIEWED, createdAt: { gt: from } }, select: { createdAt: true }, orderBy: { createdAt: "desc" } })
        return { at: reviewed?.createdAt ?? from, open: !!open }
    }

    /** How many were refused after then, of whom and why, and what the company usually has in a day. */
    private static async measure(db: Tx, companyId: string, from: Date) {
        const counted = { companyId, reason: { not: NOT_A_SIGN } }
        const usualFrom = new Date(from.getTime() - RISE.usualDays * 86_400_000)
        const [groups, before, phone] = [
            await db.checkInRefusal.groupBy({ by: ["userId", "reason"], where: { ...counted, at: { gt: from } }, _count: { _all: true }, _min: { at: true } }),
            await db.checkInRefusal.aggregate({ where: { ...counted, at: { gt: usualFrom, lte: from } }, _count: { _all: true }, _min: { at: true } }),
            // The company's first phone: how long it has had the app.
            await db.checkInPhone.aggregate({ where: { companyId }, _min: { requestedAt: true } }),
        ]
        const earliest = (dates: (Date | null)[]) => dates.reduce<Date | null>((first, d) => (d && (!first || d < first) ? d : first), null)
        const refusedBy: Record<string, number> = {}
        for (const g of groups) refusedBy[g.reason] = (refusedBy[g.reason] ?? 0) + g._count._all
        return {
            refused: groups.reduce((n, g) => n + g._count._all, 0),
            people: new Set(groups.map(g => g.userId)).size,
            refusedBy,
            since: earliest(groups.map(g => g._min.at)),
            usual: usualPerDay(before._count._all, from, earliest([before._min.at, phone._min.requestedAt])),
        }
    }

    /** Whose they were, the most first, each with why, the last one's time and its phone where it was one we know. */
    private static async byPerson(companyId: string, from: Date, timeZone: string): Promise<RefusedPerson[]> {
        const rows = await prisma.$queryRaw<{ userId: string; refused: number; refusedBy: Record<string, number>; lastAt: Date; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null; model: string | null; platform: string | null }[]>`
            WITH counted AS (
                SELECT "userId", reason, at, "phoneId" FROM "CheckInRefusal" WHERE "companyId" = ${companyId} AND at > ${from} AND reason <> ${NOT_A_SIGN}
            ), reasons AS (
                SELECT "userId", SUM(n)::int AS refused, jsonb_object_agg(reason, n) AS "refusedBy"
                FROM (SELECT "userId", reason, COUNT(*)::int AS n FROM counted GROUP BY "userId", reason) by_reason
                GROUP BY "userId"
            ), latest AS (
                SELECT DISTINCT ON ("userId") "userId", at AS "lastAt", "phoneId" FROM counted ORDER BY "userId", at DESC
            )
            SELECT r."userId", r.refused, r."refusedBy", l."lastAt", u."firstName", u."lastName", u."firstNameAr", u."lastNameAr", p.model, p.platform::text AS platform
            FROM reasons r JOIN latest l ON l."userId" = r."userId" JOIN "User" u ON u.id = r."userId" LEFT JOIN "CheckInPhone" p ON p.id = l."phoneId"
            ORDER BY r.refused DESC, l."lastAt" DESC, r."userId"
            LIMIT ${PEOPLE_SHOWN}`
        return rows.map(r => ({
            userId: r.userId, name: `${r.firstName} ${r.lastName}`.trim(), nameAr: nameInArabic(r), refused: r.refused, refusedBy: r.refusedBy,
            phone: r.platform ? { model: r.model, platform: r.platform } : null, lastAt: wallClock(r.lastAt, timeZone),
        }))
    }
}
