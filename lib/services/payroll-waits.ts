import type { Prisma } from "@prisma/client"
import { addDays } from "@/lib/attendance/calendar"
import { NO_REQUESTS, type MonthWaits, type Unreviewed } from "@/lib/payroll-waits"
import { chosenWays } from "@/lib/reimbursement-methods"
import { daysToSettle, monthKey, type Period, type ToSettle } from "./attendance-payroll"
import { lockedMonths, punchMonthsOf, settledPunches } from "./attendance-lock"
import { unreviewedDays } from "./attendance-unreviewed"
import { companyHasModule } from "./company-package"
import { afterApproved } from "./day-off-salary"
import { PLATFORM_REASON } from "./attendance-flag.service"

/**
 * Everything of a month that still waits for somebody's decision, for the
 * people on its register (LATER_CHANGES_PLAN.md §7.85; the kinds are
 * lib/payroll-waits.ts's). Each is one its own screen can still decide: a
 * thing nothing can decide any more, as its day is paid already, would stop
 * the month for good.
 *
 * Attendance's are counted from the month attendance reaches payroll, as
 * before it they cost nobody anything; leave, salary advances and expenses
 * reach payroll without it. Read as stored, so inside approval's transaction
 * it reads the month's last recompute, one query after another on its one
 * connection.
 */

type Db = Prisma.TransactionClient

export type PayrollWaits = Omit<ToSettle, "requests"> & MonthWaits

const wallClock = (local: string) => new Date(`${local}Z`)
const local = (d: Date) => d.toISOString().slice(0, 19)

/** Of these scans, which a month counts and can still take: the shift each belongs to is in it, and no month or settlement it touches is paid. */
async function inMonth(db: Db, companyId: string, key: string, punches: readonly { userId: string; local: string }[]): Promise<boolean[]> {
    if (punches.length === 0) return []
    const months = await punchMonthsOf(db, companyId, punches)
    const closed = await lockedMonths(db, companyId, months.flat())
    const settled = await settledPunches(db, companyId, punches)
    return months.map((m, i) => m.includes(key) && !settled[i] && !m.some(x => closed.has(x)))
}

async function attendanceWaits(db: Db, companyId: string, key: string, period: Period, userIds: string[], take: number) {
    const { requests, ...days } = await daysToSettle(db, companyId, period, userIds, take)
    // Everyone's overtime, someone with no payslip's too: once the month is
    // approved nobody can decide it, and it would wait on Requests for good.
    const overtime = await db.attendanceDay.count({
        where: {
            companyId, overtimeStatus: "PENDING", lockedByPayrollRunId: null, lockedBySettlementId: null, user: { status: { not: "DELETED" } },
            date: { gte: wallClock(`${period.from}T00:00:00`), lte: wallClock(`${period.to}T00:00:00`) },
        },
    })
    // A scan around midnight can be the shift's of the day before or after, in this month or beside it.
    const around = { gte: wallClock(`${addDays(period.from, -1)}T00:00:00`), lt: wallClock(`${addDays(period.to, 2)}T00:00:00`) }
    const claimed = await db.missingPunchRequest.findMany({
        where: { companyId, userId: { in: userIds }, status: "PENDING", claimedAt: around },
        select: { userId: true, claimedAt: true },
    })
    const missing = (await inMonth(db, companyId, key, claimed.map(r => ({ userId: r.userId, local: local(r.claimedAt) })))).filter(Boolean).length
    const held = (await db.attendancePunch.findMany({
        where: {
            companyId, userId: { in: userIds }, voidedAt: null, punchAtLocal: around,
            OR: [{ status: "FLAGGED" }, { status: "PENDING_DEVICE", phone: { status: "PENDING" } }],
        },
        select: { userId: true, punchAtLocal: true, status: true, flagReasons: true, phoneId: true },
    })).filter((p): p is typeof p & { userId: string } => !!p.userId)
    const counts = await inMonth(db, companyId, key, held.map(p => ({ userId: p.userId, local: local(p.punchAtLocal) })))
    const theirs = held.filter((_, i) => counts[i])
    const flagged = theirs.filter(p => p.status === "FLAGGED")
    const nizmoCheckIns = flagged.filter(p => p.flagReasons.includes(PLATFORM_REASON)).length

    const months = new Map<string, Unreviewed>()
    for (const d of await unreviewedDays(db, companyId, period, { userId: { in: userIds } })) {
        const at = d.date.slice(0, 7)
        const m = months.get(at) ?? { year: Number(at.slice(0, 4)), month: Number(at.slice(5, 7)), lateEarly: 0, absent: 0 }
        if (d.subject === "ABSENCE") m.absent += 1
        else m.lateEarly += 1
        months.set(at, m)
    }
    return {
        ...days,
        requests: {
            overtime, permissions: requests.permissions, missions: requests.missions, missing,
            checkIns: flagged.length - nizmoCheckIns,
            phones: new Set(theirs.filter(p => p.status === "PENDING_DEVICE").map(p => p.phoneId)).size,
        },
        nizmoCheckIns,
        unreviewed: [...months.values()],
        unmatched: await db.attendancePunch.count({
            where: { companyId, userId: null, voidedAt: null, punchAtLocal: { gte: wallClock(`${period.from}T00:00:00`), lt: wallClock(`${addDays(period.to, 1)}T00:00:00`) } },
        }),
    }
}

/**
 * Leave asked for over any of the period's days: approved, it can take them
 * out of this month's salary. And over earlier days alone, in the first month
 * still open: theirs are approved, so they come out of this one's
 * (lib/services/day-off-salary.ts; Codex on PR 682).
 */
async function leaveWaiting(db: Db, companyId: string, key: string, period: Period, userIds: string[]): Promise<number> {
    if (!(await companyHasModule(companyId, "DAY_OFF", db))) return 0
    const carried = (await afterApproved(db, companyId)) === key
    const from = wallClock(`${period.from}T00:00:00`)
    return db.dayOffRequest.count({
        where: {
            userId: { in: userIds }, status: "PENDING", date: { lt: wallClock(`${addDays(period.to, 1)}T00:00:00`) },
            ...(!carried && { OR: [{ endDate: { gte: from } }, { endDate: null, date: { gte: from } }] }),
        },
    })
}

/**
 * Expenses not approved yet that would be paid with this month, where the
 * company pays them back on a payslip, alone or beside another way (no ways
 * chosen is every way). An expense is paid with the month it was spent in, or
 * the first still open once that one is approved (lib/expense-payslip.ts), so
 * one spent after the period never stops this month.
 */
async function expensesWaiting(db: Db, companyId: string, period: Period, userIds: string[]): Promise<number> {
    const company = await db.company.findUnique({ where: { id: companyId }, select: { reimbursementMethods: true } })
    const ways = chosenWays(company?.reimbursementMethods ?? [])
    if (ways.length > 0 && !ways.includes("PAYSLIP")) return 0
    if (!(await companyHasModule(companyId, "COSTS", db))) return 0
    return db.expense.count({
        where: { companyId, userId: { in: userIds }, taskCostId: null, status: "WAITING", spentOn: { lte: wallClock(`${period.to}T00:00:00`) } },
    })
}

export async function payrollWaits(
    db: Db, companyId: string,
    { year, month, period, reaches }: { year: number; month: number; period: Period; reaches: boolean },
    userIds: string[], take = 50,
): Promise<PayrollWaits> {
    const attendance = reaches ? await attendanceWaits(db, companyId, monthKey(year, month), period, userIds, take) : {
        count: 0, byStatus: { INCOMPLETE: 0, TO_CONFIRM: 0 }, days: [], requests: {}, nizmoCheckIns: 0, unreviewed: [], unmatched: 0,
    }
    return {
        ...attendance,
        requests: {
            ...NO_REQUESTS, ...attendance.requests,
            leave: await leaveWaiting(db, companyId, monthKey(year, month), period, userIds),
            // A first installment in this month, or one that's passed: approved now, it starts at the earliest here.
            advances: await db.salaryAdvance.count({
                where: { companyId, userId: { in: userIds }, status: "PENDING", OR: [{ firstYear: { lt: year } }, { firstYear: year, firstMonth: { lte: month } }] },
            }),
        },
        expenses: await expensesWaiting(db, companyId, period, userIds),
    }
}
