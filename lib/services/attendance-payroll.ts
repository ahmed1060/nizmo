import { Prisma } from "@prisma/client"
import { nameInArabic } from "@/lib/names"
import { addDays } from "@/lib/attendance/calendar"
import { calendarDateStr } from "@/lib/time"
import type { AttendanceMoney } from "@/lib/register"

/**
 * Attendance at the payroll boundary (ATTENDANCE_PLAN.md §12).
 *
 * Before a company's chosen month, attendance is measured and priced but
 * reaches nobody's pay: the register shows what it would have cost — the dry
 * run (§20, Phase 1). From that month, its money is a line on the payslip,
 * and approval writes it down as entries, reconciled, never appended.
 */

type Db = Prisma.TransactionClient

const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`
const monthStart = (year: number, month: number) => new Date(`${monthKey(year, month)}-01T00:00:00Z`)

/**
 * A payroll month's attendance days, both counted (LATER_CHANGES_PLAN.md
 * §7.10, PR 430): from the day after the month before's close to its own,
 * so what payroll reads of attendance is its period, not its calendar month.
 */
export type Period = { from: string; to: string }
const daysOf = (period: Period) => ({ gte: new Date(`${period.from}T00:00:00Z`), lte: new Date(`${period.to}T00:00:00Z`) })

/** Whether this month's attendance reaches payroll: on or after the company's chosen month. */
export function attendanceReaches(from: Date | null, year: number, month: number): boolean {
    return from !== null && monthStart(year, month).getTime() >= from.getTime()
}

/**
 * Each person's attendance money for a month, from the days as derived: the
 * sum of each day's priced parts (§12.2). A day priced before the parts were
 * kept is split by the day-fractions each cause charged — and approval
 * rebuilds every day first, so what is approved is always exact. The mission
 * allowance (§6.10, PR 288) is the sum of the days' allowances. A day a
 * final settlement counted is that settlement's, never a payroll's too,
 * should they be taken back on (Codex review on PR 430). `also` narrows
 * the days further, as a settlement does to those no payroll paid.
 */
export async function attendanceMoney(db: Db, companyId: string, period: Period, also: Prisma.AttendanceDayWhereInput = {}): Promise<Map<string, AttendanceMoney>> {
    const days = await db.attendanceDay.findMany({
        where: { ...also, companyId, lockedBySettlementId: null, date: daysOf(period) },
        select: { userId: true, status: true, deductionMinor: true, overtimeMinor: true, missionAllowanceMinor: true, breakdown: true },
    })
    const out = new Map<string, AttendanceMoney>()
    for (const d of days) {
        const sum = out.get(d.userId) ?? { lateness: 0, earlyLeave: 0, absence: 0, overtime: 0, missionAllowance: 0 }
        const b = (d.breakdown ?? {}) as {
            minor?: { lateness: number; earlyLeave: number; absence: number }
            lateness?: { days: number }; earlyLeave?: { days: number }; absenceDays?: number
        }
        if (b.minor) {
            sum.lateness += b.minor.lateness
            sum.earlyLeave += b.minor.earlyLeave
            sum.absence += b.minor.absence
        } else if (d.deductionMinor > 0) {
            // Priced before the parts were kept: split by each cause's share of
            // the day-fractions charged, the remainder to the last, so the
            // parts still add up to the day.
            const late = b.lateness?.days ?? 0, early = b.earlyLeave?.days ?? 0, absent = b.absenceDays ?? 0
            const total = late + early + absent
            if (total <= 0) sum.absence += d.deductionMinor
            else {
                const l = Math.round(d.deductionMinor * late / total), e = Math.round(d.deductionMinor * early / total)
                sum.lateness += l
                sum.earlyLeave += e
                sum.absence += d.deductionMinor - l - e
            }
        }
        sum.overtime += d.overtimeMinor
        sum.missionAllowance += d.missionAllowanceMinor
        out.set(d.userId, sum)
    }
    return out
}

/** A day of the month that payroll waits on (§6.9, decision 14, PR 276). */
export type DayToSettle = {
    userId: string; name: string
    /** In Arabic, or none, for the page to name them in its language (LATER_CHANGES_PLAN.md §3.1, 8m). */
    nameAr: string | null
    date: string; status: "INCOMPLETE" | "TO_CONFIRM"
    firstIn: string | null; lastOut: string | null
}
export type TaskCheckInToSettle = {
    userId: string; name: string; nameAr: string | null
    date: string; taskId: string; taskTitle: string
}

export type ToSettle = {
    count: number
    /** How many of each kind, so what's left over past the list opens its own (review on PR 276). */
    byStatus: { INCOMPLETE: number; TO_CONFIRM: number }
    days: DayToSettle[]
    taskCheckIns?: TaskCheckInToSettle[]
    /** The month's requests not yet decided: a warning, not a reason to wait (decision 24). */
    requests: { permissions: number; missing: number; overtime: number; missions: number }
}

async function pendingTaskCheckIns(db: Db, companyId: string, period: Period, userIds: string[]): Promise<TaskCheckInToSettle[]> {
    if (!userIds.length) return []
    // A candidate may belong to a shift on either side of its local date.
    // Compare ISO timestamps as text so historical task JSON is never cast by SQL.
    const from = addDays(period.from, -2), to = addDays(period.to, 3)
    const rows = await db.$queryRaw<{ taskId: string; taskTitle: string; timestamp: string; userId: string; storedAt: Date | null }[]>`
        SELECT t.id AS "taskId", t.title AS "taskTitle", c.value->>'date' AS "timestamp",
            c.value->>'authorId' AS "userId", p."punchAtLocal" AS "storedAt"
        FROM "Task" t
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.comments) = 'array' THEN t.comments ELSE '[]'::jsonb END) c(value)
        LEFT JOIN "AttendancePunch" p ON p."companyId" = t."companyId" AND p.source = 'TASK'
            AND p."sourceKey" = t.id || ':' || (c.value->>'date')
        WHERE t."companyId" = ${companyId}
            AND t.comments @> '[{"type":"LOCATION_ADDED","attendance":true}]'::jsonb
            AND c.value @> '{"type":"LOCATION_ADDED","attendance":true}'::jsonb
            AND (c.value->>'authorId') = ANY(${userIds}::text[])
            AND COALESCE(c.value->>'verificationStatus', 'UNVERIFIED') = 'UNVERIFIED'
            AND ((c.value->>'date') >= ${from} AND (c.value->>'date') < ${to}
                OR (p."punchAtLocal" >= ${new Date(from)} AND p."punchAtLocal" < ${new Date(to)}))
            AND (p.id IS NULL OR p."voidedAt" IS NULL)
    `
    if (!rows.length) return []
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } })
    const { localAt } = await import("./task-check-in")
    const candidates = rows.flatMap((row, index) => {
        if (!Number.isFinite(Date.parse(row.timestamp))) return []
        const local = row.storedAt?.toISOString().slice(0, 19) ?? localAt(new Date(row.timestamp), company.timezone)
        return [{ key: String(index), userId: row.userId, local }]
    })
    const { AttendanceEngineService } = await import("./attendance-engine.service")
    const today = calendarDateStr(new Date(), company.timezone)
    const days = (await AttendanceEngineService.taskCheckInDays(db, companyId, company.timezone, period.from,
        today < period.to ? today : period.to, candidates)).filter(day => day.movesBoundary)
    if (!days.length) return []
    const frozen = await db.attendanceDay.findMany({
        where: { companyId, userId: { in: userIds }, date: daysOf(period), OR: [
            { lockedByPayrollRunId: { not: null } }, { lockedBySettlementId: { not: null } },
        ] },
        select: { userId: true, date: true },
    })
    const locked = new Set(frozen.map(d => `${d.userId}:${d.date.toISOString().slice(0, 10)}`))
    const people = await db.user.findMany({
        where: { companyId, id: { in: userIds } },
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    })
    const names = new Map(people.map(person => [person.id, person]))
    const results = new Map<string, TaskCheckInToSettle>()
    for (const day of days) {
        const { userId, taskId, taskTitle } = rows[Number(day.key)]
        const person = names.get(userId)
        if (!person || locked.has(`${userId}:${day.date}`)) continue
        results.set(`${userId}:${day.date}:${taskId}`, {
            userId, taskId, taskTitle, date: day.date,
            name: [person.firstName, person.lastName].filter(Boolean).join(" "), nameAr: nameInArabic(person),
        })
    }
    return [...results.values()].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)
        || a.taskTitle.localeCompare(b.taskTitle) || a.taskId.localeCompare(b.taskId))
}

/**
 * What a month's payroll waits on, for the people on its register (§6.9,
 * §12.1, decisions 14 and 24, PR 276): its days still incomplete or a
 * departure to confirm, the first `take` of them listed, by date; and how
 * many of its requests are not yet decided. From the days as stored, so
 * inside approval's transaction it reads the month's last recompute.
 */
export async function daysToSettle(db: Db, companyId: string, period: Period, userIds: string[], take = 50, includeTaskCheckIns = true): Promise<ToSettle> {
    const date = daysOf(period)
    const people = { companyId, userId: { in: userIds }, date }
    const waiting = { ...people, status: { in: ["INCOMPLETE", "TO_CONFIRM"] as ("INCOMPLETE" | "TO_CONFIRM")[] } }
    // One after another: inside approval's transaction, two queries at once
    // on one connection is what #268 took out.
    const byStatus = {
        INCOMPLETE: await db.attendanceDay.count({ where: { ...people, status: "INCOMPLETE" } }),
        TO_CONFIRM: await db.attendanceDay.count({ where: { ...people, status: "TO_CONFIRM" } }),
    }
    const taskCheckIns = includeTaskCheckIns ? await pendingTaskCheckIns(db, companyId, period, userIds) : []
    const taskDays = new Map(taskCheckIns.map(d => [`${d.userId}:${d.date}`, d]))
    const alsoWaiting = taskDays.size ? await db.attendanceDay.count({
        where: { ...waiting, OR: [...taskDays.values()].map(d => ({ userId: d.userId, date: new Date(d.date) })) },
    }) : 0
    const scanCount = byStatus.INCOMPLETE + byStatus.TO_CONFIRM
    const count = scanCount + taskDays.size - alsoWaiting
    const days = scanCount === 0 ? [] : await db.attendanceDay.findMany({
        where: waiting,
        orderBy: [{ date: "asc" }, { user: { firstName: "asc" } }, { userId: "asc" }],
        take,
        select: { userId: true, date: true, status: true, firstInAt: true, lastOutAt: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
    })
    const permissions = await db.permissionRequest.count({ where: { ...people, status: "PENDING" } })
    const missing = await db.missingPunchRequest.count({ where: { ...people, status: "PENDING" } })
    const overtime = await db.attendanceDay.count({ where: { ...people, overtimeStatus: "PENDING" } })
    // Missions waiting with a day in the month (ATTENDANCE_PLAN.md §6.10, PR 283).
    const missions = await db.missionRequest.count({
        where: { companyId, userId: { in: userIds }, status: "PENDING", startDate: { lte: date.lte }, endDate: { gte: date.gte } },
    })
    return {
        count,
        byStatus,
        days: days.map(d => ({
            userId: d.userId,
            name: [d.user.firstName, d.user.lastName].filter(Boolean).join(" "),
            nameAr: nameInArabic(d.user),
            date: d.date.toISOString().slice(0, 10),
            status: d.status as DayToSettle["status"],
            firstIn: d.firstInAt?.toISOString() ?? null,
            lastOut: d.lastOutAt?.toISOString() ?? null,
        })),
        ...(taskCheckIns.length ? { taskCheckIns } : {}),
        requests: { permissions, missing, overtime, missions },
    }
}

/** Whose days a refusal names: each once, in the order listed. */
export const namesOf = (days: { name: string }[]) => days.map(d => d.name).filter((n, i, all) => all.indexOf(n) === i)

/** What a refusal carries of what waits: how many, whose, of each kind, and the first of them. */
export const waitingOf = (t: ToSettle) => ({ count: t.count, names: namesOf([...t.days, ...(t.taskCheckIns ?? [])]), byStatus: t.byStatus, days: t.days, taskCheckIns: t.taskCheckIns })

/**
 * Overtime still waiting for a decision when the month's payroll is approved
 * is rejected (§12.1): once paid, nobody can approve it into that month.
 */
export async function rejectPendingOvertime(tx: Db, companyId: string, period: Period, actorId: string) {
    const waiting = await tx.attendanceDay.findMany({
        where: { companyId, overtimeStatus: "PENDING", date: daysOf(period) },
        select: { userId: true, date: true },
    })
    for (const d of waiting) {
        await tx.overtimeApproval.upsert({
            where: { userId_date: { userId: d.userId, date: d.date } },
            create: { companyId, userId: d.userId, date: d.date, status: "REJECTED", approvedMinutes: 0, note: "Not approved before payroll", decidedById: actorId },
            update: {},
        })
    }
    return waiting.length
}

const CATEGORIES = [
    ["LATENESS", "lateness"], ["EARLY_LEAVE", "earlyLeave"], ["ABSENCE", "absence"], ["OVERTIME", "overtime"],
    // The mission allowance (§6.10, PR 288): an earning, as overtime is.
    ["MISSION_ALLOWANCE", "missionAllowance"],
] as const

/**
 * Writes what the approved payslips carry as attendance entries (§12.2), one
 * per person, month and category: replaced where it differs, left where it
 * matches, removed where it no longer applies. Approving again can therefore
 * never count twice.
 */
export async function reconcileEntries(
    tx: Db, companyId: string, year: number, month: number, payrollRunId: string,
    people: { userId: string; excluded: boolean; attendance?: AttendanceMoney }[],
) {
    const existing = await tx.attendancePayrollEntry.findMany({ where: { companyId, year, month } })
    const keep = new Set<string>()
    let written = 0
    for (const person of people) {
        if (person.excluded || !person.attendance) continue
        for (const [category, field] of CATEGORIES) {
            const amountMinor = person.attendance[field]
            if (amountMinor <= 0) continue
            keep.add(`${person.userId}:${category}`)
            const was = existing.find(e => e.userId === person.userId && e.category === category)
            if (was && was.amountMinor === amountMinor && was.payrollRunId === payrollRunId) continue
            await tx.attendancePayrollEntry.upsert({
                where: { companyId_userId_year_month_category: { companyId, userId: person.userId, year, month, category } },
                create: { companyId, userId: person.userId, year, month, category, amountMinor, payrollRunId },
                update: { amountMinor, payrollRunId },
            })
            written += 1
        }
    }
    const stale = existing.filter(e => !keep.has(`${e.userId}:${e.category}`)).map(e => e.id)
    if (stale.length > 0) await tx.attendancePayrollEntry.deleteMany({ where: { id: { in: stale } } })
    return { written, removed: stale.length }
}

/**
 * Stamps the month's days with the run that paid them: the record of which approval froze each.
 *
 * What a frozen day holds is what was paid. A day's deduction and overtime
 * stay as priced whether or not attendance reached this payroll: that is
 * how a dry run is read afterwards. Its mission allowance stays only for
 * those in `allowancePaidTo`, whose payslips carried one. For anyone else
 * (the whole company in a month approved before attendance reaches
 * payroll, someone left out of the run) it is cleared on the days frozen
 * now, so that nothing reads as paid that wasn't (review on PR 288).
 */
export async function stampDays(tx: Db, companyId: string, period: Period, payrollRunId: string, allowancePaidTo: readonly string[]) {
    // Never a day a final settlement counted: it paid that day, allowance and all (Codex review on PR 430).
    const freezing = { companyId, lockedByPayrollRunId: null, lockedBySettlementId: null, date: daysOf(period) }
    await tx.attendanceDay.updateMany({
        where: { ...freezing, missionAllowanceMinor: { gt: 0 }, ...(allowancePaidTo.length > 0 ? { userId: { notIn: [...allowancePaidTo] } } : {}) },
        data: { missionAllowanceMinor: 0 },
    })
    return (await tx.attendanceDay.updateMany({
        where: freezing,
        data: { lockedByPayrollRunId: payrollRunId },
    })).count
}

export { monthKey }
