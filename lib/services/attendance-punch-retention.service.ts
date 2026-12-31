import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDays, toDateString } from "@/lib/attendance/calendar"
import { keptYearStart, punchesKeptFrom, punchesMayBeGone, punchMayGo } from "@/lib/attendance/punch-retention"
import { lastDayOf, monthKeyOf, nextMonth } from "@/lib/payroll-period"
import { calendarDateStr } from "@/lib/time"
import { LOCK_WAIT, lockMonths, lockedMonths } from "./attendance-lock"
import { AuditLogService } from "./audit-log.service"
import { PayrollPeriodService } from "./payroll-period.service"

/**
 * Deletes raw punches kept for their own year and the next, where the day
 * they belong to is locked (ATTENDANCE_PLAN.md §15): nightly, from
 * /api/cron/prune. For good: only a backup still has them.
 *
 * Kept, however old:
 *   - every punch of a calendar month payroll hasn't closed whole, as its
 *     days can still be worked out again;
 *   - one nobody is matched to yet, or that belongs to no locked day;
 *   - the company's first counted punch, as its days start from it
 *     (attendance-engine.service.ts).
 *
 * Nothing is worked out again from what's gone: a month that old is left as
 * it was paid (mayBeGone, asked by the engine).
 */

type Db = Prisma.TransactionClient | typeof prisma

/** How many punches are looked at, and deleted, in one transaction. */
export const PUNCH_BATCH = 1000
/** The most one company loses in a night; the rest goes the next. */
export const MOST_A_NIGHT = 50_000

const at = (date: string) => new Date(`${date}T00:00:00Z`)
const monthOf = (d: Date) => d.toISOString().slice(0, 7)
const following = (month: string) => {
    const next = nextMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))
    return monthKeyOf(next.year, next.month)
}

export class AttendancePunchRetentionService {
    /** The date a company's punches are kept from, today being this date there. */
    static async keptFrom(db: Db, companyId: string, today: string): Promise<string> {
        const { from } = await PayrollPeriodService.periodOf(db, companyId, Number(keptYearStart(today).slice(0, 4)), 1)
        return punchesKeptFrom(from)
    }

    /** Whether punches a calendar month ('YYYY-MM') is worked out from may be gone: worked out now, its people would read as absent. */
    static async mayBeGone(db: Db, companyId: string, month: string, today: string): Promise<boolean> {
        if (`${month}-01` >= keptYearStart(today)) return false
        return punchesMayBeGone(month, await this.keptFrom(db, companyId, today))
    }

    /** The nightly job's: every company's, each by its own calendar. One failing doesn't stop the others; the job still fails, saying which. */
    static async prune(now = new Date(), most = MOST_A_NIGHT): Promise<number> {
        // By the clock furthest ahead, so no company's new year is missed; each is then asked by its own.
        const soonest = keptYearStart(calendarDateStr(now, "Pacific/Kiritimati"))
        const companies = await prisma.company.findMany({
            where: { attendancePunches: { some: { userId: { not: null }, punchAtLocal: { lt: at(soonest) } } } },
            select: { id: true, timezone: true },
        })
        let deleted = 0
        const failed: string[] = []
        for (const { id, timezone } of companies) {
            try {
                deleted += await this.pruneCompany(id, calendarDateStr(now, timezone), most)
            } catch (error) {
                console.error("[attendance] deleting old punches failed", id, error)
                failed.push(`${id} ${error instanceof Error ? error.message : String(error)}`)
            }
        }
        if (failed.length > 0) throw new Error(`Deleting old punches failed for ${failed.length} company(ies): ${failed.join("; ")}`)
        return deleted
    }

    private static async pruneCompany(companyId: string, today: string, most: number): Promise<number> {
        const keptFrom = await this.keptFrom(prisma, companyId, today)
        // The one the engine starts the company's days from.
        const first = await prisma.attendancePunch.findFirst({
            where: { companyId, status: "ACCEPTED", voidedAt: null }, orderBy: [{ punchAtLocal: "asc" }, { id: "asc" }], select: { id: true },
        })
        const old = (from: Date | null, to: Date): Prisma.AttendancePunchWhereInput => ({
            companyId, userId: { not: null }, ...(first ? { id: { not: first.id } } : {}),
            punchAtLocal: { ...(from ? { gte: from } : {}), lt: to },
        })
        let deleted = 0
        // One calendar month after another, only those that still have punches.
        for (let from: Date | null = null; deleted < most;) {
            const next: { punchAtLocal: Date } | null = await prisma.attendancePunch.findFirst({ where: old(from, at(keptFrom)), orderBy: { punchAtLocal: "asc" }, select: { punchAtLocal: true } })
            if (!next) break
            const month = monthOf(next.punchAtLocal)
            from = at(`${following(month)}-01`)
            deleted += await this.pruneMonth(companyId, month, old(at(`${month}-01`), from < at(keptFrom) ? from : at(keptFrom)), most - deleted)
        }
        return deleted
    }

    /** One calendar month's, `most` of them at most, in batches, each under the locks every write to that month takes (§12.1). */
    private static async pruneMonth(companyId: string, month: string, old: Prisma.AttendancePunchWhereInput, most: number): Promise<number> {
        const last = lastDayOf(Number(month.slice(0, 4)), Number(month.slice(5, 7)))
        // Beside its first day and its last, another month's: a night shift's punch may be theirs.
        const before = addDays(`${month}-01`, -1), next = addDays(last, 1)
        let deleted = 0
        let seen: { id: string; punchAtLocal: Date } | null = null
        while (deleted < most) {
            const take = Math.min(PUNCH_BATCH, most - deleted)
            const after: Prisma.AttendancePunchWhereInput = seen ? { OR: [{ punchAtLocal: { gt: seen.punchAtLocal } }, { punchAtLocal: seen.punchAtLocal, id: { gt: seen.id } }] } : {}
            const batch: { punches: { id: string; userId: string | null; punchAtLocal: Date }[]; gone: number } | null = await prisma.$transaction(async tx => {
                await lockMonths(tx, companyId, [before, month, next].map(d => d.slice(0, 7)))
                // Its days after its close are the next payroll month's (LATER_CHANGES_PLAN.md §7.10): both, or nothing.
                const payrollMonth = await PayrollPeriodService.payrollMonthsOf(tx, companyId, [before, last, next])
                const locked = await lockedMonths(tx, companyId, [month, ...payrollMonth.values()])
                if (!locked.has(month) || !locked.has(payrollMonth.get(last)!)) return null
                const paidOn = (date: string) => locked.has(payrollMonth.get(date) ?? month)
                const punches = await tx.attendancePunch.findMany({
                    where: { AND: [old, after] }, orderBy: [{ punchAtLocal: "asc" }, { id: "asc" }], take,
                    select: { id: true, userId: true, punchAtLocal: true },
                })
                if (punches.length === 0) return { punches, gone: 0 }
                const days = await tx.attendanceDay.findMany({
                    where: {
                        companyId, userId: { in: [...new Set(punches.map(p => p.userId!))] },
                        date: { gte: at(addDays(toDateString(punches[0].punchAtLocal), -1)), lte: at(addDays(toDateString(punches.at(-1)!.punchAtLocal), 1)) },
                    },
                    select: { userId: true, date: true, lockedByPayrollRunId: true, lockedBySettlementId: true },
                })
                const lockedOn = new Map<string, Map<string, boolean>>()
                for (const d of days) {
                    if (!lockedOn.has(d.userId)) lockedOn.set(d.userId, new Map())
                    lockedOn.get(d.userId)!.set(toDateString(d.date), !!(d.lockedByPayrollRunId || d.lockedBySettlementId))
                }
                const ids = punches.filter(p => punchMayGo(toDateString(p.punchAtLocal), lockedOn.get(p.userId!) ?? new Map(), paidOn)).map(p => p.id)
                if (ids.length === 0) return { punches, gone: 0 }
                const { count } = await tx.attendancePunch.deleteMany({ where: { id: { in: ids } } })
                // Said with the deletion, or neither: nothing else shows they were ever there.
                await AuditLogService.log("SYSTEM_PRUNE_PUNCHES", "SYSTEM", "MAINTENANCE", { tx, companyId, details: { month, deletedCount: count } })
                return { punches, gone: count }
            }, LOCK_WAIT)
            if (!batch) return deleted
            deleted += batch.gone
            if (batch.punches.length < take) return deleted
            seen = batch.punches.at(-1)!
        }
        return deleted
    }
}
