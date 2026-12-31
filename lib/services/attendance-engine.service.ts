import { createHash } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { calendarDateStr } from "@/lib/time"
import { addDays, expectedDay, observedHolidays, scheduleIdOn, toDateString, versionOn, companyWeekOn, type ExpectedDay, type Schedule } from "@/lib/attendance/calendar"
import { paysOnlyApproved, policyOn, type PolicyBody } from "@/lib/attendance/policy"
import { assignPunches, debounce, measureDay, priceMonth, paidMinutesOf, type DayMission, type DayStatus, type EnginePunch, type IncompleteSettled, type PricingInput } from "@/lib/attendance/engine"
import { localToInstant } from "@/lib/attendance/punch-import"
import { employmentSpans, suspensionSpans } from "@/lib/employment"
import { rateAt } from "@/lib/salary-history"
import { daysInMonth, toMinor } from "@/lib/payroll"
import { SCHEDULE_INCLUDE, serializeSchedule } from "./attendance-calendar.service"
import { AttendancePolicyService } from "./attendance-policy.service"
import { lockMonths, lockedMonths } from "./attendance-lock"
import { AttendancePunchRetentionService } from "./attendance-punch-retention.service"
import { PayrollPeriodService } from "./payroll-period.service"
import { monthKeyOf, nextMonth } from "@/lib/payroll-period"
import { NotificationService } from "./notification.service"
import { overtimeStartsWaiting, tellOvertimeWaits, type OvertimeWaiting } from "./attendance-deciders"
import { ATTENDANCE_PAGE } from "@/lib/attendance-notice-target"
import type { NoticeKey } from "@/lib/notice"
import { nameInArabic } from "@/lib/names"
import { startMovedBetween } from "@/lib/contract-start"
import { notOwnerIn } from "@/lib/owners"

/**
 * Rebuilding attendance days (ATTENDANCE_PLAN.md §11). Pure and idempotent:
 * the same inputs give the same days, so it runs whenever an input changes —
 * a punch, the calendar, the policy, a leave decision — and nightly as a
 * reconciliation. A day whose inputs did not change is not written again
 * (inputsHash); a day in a month whose payroll is approved or paid is never
 * rewritten (§12).
 *
 * Days are derived from the company's first punch on, never before it: a
 * company that switches attendance on in October has no September punches,
 * and calling every September working day an absence would be inventing
 * deductions for a month nobody was measured in. Nor are today's or later
 * days derived — a day is measured once it is over.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const wallClock = (local: string) => new Date(`${local}Z`)
const wallClockText = (d: Date) => d.toISOString().slice(0, 19)
const monthEnd = (month: string) => `${month}-${String(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))).padStart(2, "0")}`

/**
 * How far back a change reworks days by itself: the first of the month a year
 * before today's. Nothing older is rebuilt implicitly: a change dated that far
 * back is a correction for somebody to look at, not a cascade.
 */
export function reworkFloor(today: string): string {
    return `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`
}

/** The months from one date's month to another's, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
    const out: string[] = []
    let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))]
    const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))]
    while (y < ty || (y === ty && m <= tm)) {
        out.push(`${y}-${String(m).padStart(2, "0")}`)
        m += 1
        if (m > 12) { m = 1; y += 1 }
    }
    return out
}

function hashOf(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

/**
 * How recent a day must be for its becoming absent, incomplete or a departure to confirm to be told
 * to the person (§13.4): yesterday's, and a weekend's worth before it — not
 * the days of a month imported or rebuilt long after.
 */
export const NOTIFY_RECENT_DAYS = 3
/** What a person is told of a recent day that needs them (§13.4), by its status. */
const DAY_NOTICE = new Map<string, NoticeKey>([
    ["ABSENT", "notice_att_day_absent"],
    ["INCOMPLETE", "notice_att_day_incomplete"],
    ["TO_CONFIRM", "notice_att_day_to_confirm"],
])

/** The most days one list returns; the route asks for one more, to know it stopped short. */
export const DAY_LIST_LIMIT = 3000

export type RecomputeResult = { month: string; locked: boolean; derived: number; written: number; removed: number; discrepancies?: number }

/** One day as derived: the row recomputeMonth stores, and the simulator compares. */
type DerivedDay = {
    userId: string; date: string; row: Omit<Prisma.AttendanceDayUncheckedCreateInput, "companyId" | "userId" | "date" | "inputsHash">; inputsHash: string
    deductionDays: number; deductionMinor: number; overtimeMinor: number; missionAllowanceMinor: number
}

/** A day as it stands, not kept: its wall-clock times, and its shift's end in minutes from its midnight. */
export type LiveDay = {
    userId: string; date: string; status: DayStatus; firstIn: string | null; lastOut: string | null
    punches: number; lateMinutes: number; endMinutes: number | null
}

type TaskCheckIn = { key: string; userId: string; local: string }
type CheckInDay = { key: string; date: string; movesBoundary: boolean }

/**
 * Derives a month's days for a company — everyone, or only these people —
 * and writes nothing. With a draft policy, every day is priced under it
 * instead of the versions in force. With `only`, just those dates, today
 * among them if asked for, as far as it has gone (liveDays).
 */
async function deriveMonth(
    tx: Prisma.TransactionClient, companyId: string, month: string, tz: string, today: string,
    userIds?: readonly string[], draft?: PolicyBody,
    checkIns?: { candidates: readonly TaskCheckIn[]; from: string; days: CheckInDay[] },
    only?: { from: string; through: string },
): Promise<{ from: string; through: string; days: DerivedDay[] }> {
    const first = await tx.attendancePunch.findFirst({
        where: { companyId, status: "ACCEPTED", voidedAt: null }, orderBy: { punchAtLocal: "asc" }, select: { punchAtLocal: true },
    })
    const earliest = first ? wallClockText(first.punchAtLocal).slice(0, 10) : "9999-12-31"
    const from = [only?.from ?? `${month}-01`, checkIns && checkIns.from < earliest ? checkIns.from : earliest].sort()[1]
    const through = only?.through ?? [monthEnd(month), addDays(today, -1)].sort()[0]
    const scope = userIds ? { userId: { in: [...userIds] } } : {}

    if (from > through) return { from, through, days: [] }

    // A day either side, for night shifts that start before the month or end after it.
    const loadFrom = addDays(from, -1), loadTo = addDays(through, 1)
    const [schedules, assignments, defaults, people, central, exclusions, own, punches, leave, permissions, decisions, excuses, missions, publicChanges] = await Promise.all([
        tx.workSchedule.findMany({ where: { companyId }, include: SCHEDULE_INCLUDE }),
        tx.userSchedule.findMany({ where: { schedule: { companyId }, ...scope }, select: { userId: true, scheduleId: true, effectiveFrom: true } }),
        tx.scheduleDefault.findMany({ where: { companyId }, select: { scheduleId: true, effectiveFrom: true } }),
        tx.user.findMany({
            // No days for an owner that month, their punches counting for nothing (LATER_CHANGES_PLAN.md §7.3, PR 426).
            where: { companyId, status: { not: "DELETED" }, ...notOwnerIn(month), ...(userIds ? { id: { in: [...userIds] } } : {}) },
            select: {
                id: true,
                EmploymentEvent: { select: { type: true, effectiveFrom: true, deductSuspension: true, createdAt: true } },
                SalaryChange: { select: { monthlyAmount: true, effectiveFrom: true, createdAt: true } },
            },
        }),
        tx.publicHoliday.findMany({ where: { country: "EG", date: { gte: wallClock(`${loadFrom}T00:00:00`), lte: wallClock(`${loadTo}T00:00:00`) } } }),
        tx.companyHolidayExclusion.findMany({ where: { companyId }, select: { publicHolidayId: true } }),
        tx.companyHoliday.findMany({ where: { companyId, date: { gte: wallClock(`${loadFrom}T00:00:00`), lte: wallClock(`${loadTo}T00:00:00`) } } }),
        tx.attendancePunch.findMany({
            where: {
                companyId, status: "ACCEPTED", voidedAt: null, userId: { not: null }, ...scope,
                punchAtLocal: { gte: wallClock(`${loadFrom}T00:00:00`), lt: wallClock(`${addDays(loadTo, 1)}T00:00:00`) },
            },
            select: { id: true, userId: true, punchAtLocal: true, direction: true, source: true },
        }),
        tx.dayOffRequest.findMany({
            where: { status: "APPROVED", user: { companyId }, ...scope, date: { lte: wallClock(`${loadTo}T23:59:59`) } },
            select: { userId: true, date: true, endDate: true },
        }),
        // Approved permission hours excuse lateness or early leave (§6.6).
        tx.permissionRequest.findMany({
            where: { companyId, status: "APPROVED", ...scope, date: { gte: wallClock(`${from}T00:00:00`), lte: wallClock(`${through}T00:00:00`) } },
            select: { userId: true, date: true, type: true, startMinutes: true, endMinutes: true },
        }),
        tx.overtimeApproval.findMany({
            where: { companyId, ...scope, date: { gte: wallClock(`${from}T00:00:00`), lte: wallClock(`${through}T00:00:00`) } },
            select: { userId: true, date: true, status: true, approvedMinutes: true },
        }),
        // What somebody excused on the exceptions screen (§13.1), and early leave they accepted,
        // which settles a departure to confirm (§6.9, PR 274).
        tx.attendanceDayDecision.findMany({
            where: {
                companyId, ...scope, date: { gte: wallClock(`${from}T00:00:00`), lte: wallClock(`${through}T00:00:00`) },
                OR: [{ outcome: "EXCUSED" }, { outcome: "ACCEPTED", subject: { in: ["EARLY_LEAVE", "INCOMPLETE"] } }],
            },
            select: { userId: true, date: true, subject: true, outcome: true },
        }),
        // Approved missions that reach the dates measured (§6.10, PR 281): one by days may have begun before them.
        tx.missionRequest.findMany({
            where: { companyId, status: "APPROVED", ...scope, startDate: { lte: wallClock(`${through}T00:00:00`) }, endDate: { gte: wallClock(`${from}T00:00:00`) } },
            select: { userId: true, kind: true, startDate: true, endDate: true, hoursPart: true },
        }),
        // Whether the public holidays apply, by date (FIRST_CHANGES_PLAN.md §6, PR 362).
        tx.publicHolidaysChange.findMany({ where: { companyId }, select: { effectiveFrom: true, apply: true } }),
    ])
    // A draft (the simulator, §6.7) stands in for every version.
    const policies = draft ? [{ id: "draft", effectiveFrom: "0000-01-01", body: draft }] : await AttendancePolicyService.versions(companyId)

    const bySchedule = new Map<string, Schedule>(schedules.map(s => [s.id, serializeSchedule(s)]))
    const defaultChanges = defaults.map(d => ({ scheduleId: d.scheduleId, effectiveFrom: toDateString(d.effectiveFrom) }))
    const weeks = policies.map(p => ({ effectiveFrom: p.effectiveFrom, workWeek: p.body.workWeek }))
    const holidays = observedHolidays(
        central.map(h => ({ id: h.id, date: toDateString(h.date), name: h.name })),
        new Set(exclusions.map(e => e.publicHolidayId)),
        own.map(h => ({ id: h.id, date: toDateString(h.date), name: h.name, isPaid: h.isPaid })),
        loadFrom, loadTo,
        publicChanges.map(c => ({ effectiveFrom: toDateString(c.effectiveFrom), apply: c.apply })),
    )
    const dates: string[] = []
    for (let d = loadFrom; d <= loadTo; d = addDays(d, 1)) dates.push(d)

    const out: DerivedDay[] = []
    const excusedOn = (userId: string, day: string) => {
        const mine = excuses.filter(x => x.userId === userId && toDateString(x.date) === day && x.outcome === "EXCUSED").map(x => x.subject)
        return mine.length === 0 ? undefined : { lateness: mine.includes("LATENESS"), earlyLeave: mine.includes("EARLY_LEAVE"), absence: mine.includes("ABSENCE") }
    }
    const departureConfirmedOn = (userId: string, day: string) =>
        excuses.some(x => x.userId === userId && toDateString(x.date) === day && x.outcome === "ACCEPTED" && x.subject === "EARLY_LEAVE")
    // A day with one scan, marked absent or accepted as it is (§6.9, decision 22, PR 275).
    const incompleteOn = (userId: string, day: string): IncompleteSettled | undefined => {
        const d = excuses.find(x => x.userId === userId && toDateString(x.date) === day && x.subject === "INCOMPLETE")
        return d ? (d.outcome === "ACCEPTED" ? "ABSENT" : "AS_IT_IS") : undefined
    }
    for (const person of people) {
        const mine = assignments.filter(a => a.userId === person.id).map(a => ({ scheduleId: a.scheduleId, effectiveFrom: toDateString(a.effectiveFrom) }))
        const plans = new Map<string, { expected: ExpectedDay; scheduleId: string | null; schedule: Schedule | null }>()
        for (const date of dates) {
            const scheduleId = scheduleIdOn(mine, defaultChanges, date)
            const schedule = scheduleId ? bySchedule.get(scheduleId) ?? null : null
            plans.set(date, { scheduleId, schedule, expected: expectedDay({ date, schedule, companyWorkWeek: companyWeekOn(weeks, date), holiday: holidays.get(date) ?? null }) })
        }
        const own: EnginePunch[] = punches.filter(p => p.userId === person.id).map(p => ({ id: p.id, at: wallClockText(p.punchAtLocal), direction: p.direction, ...(p.source === "TASK" ? { fromTask: true } : {}) }))
        const expected = new Map([...plans].map(([d, p]) => [d, p.expected]))
        const grouped = assignPunches(own, expected)
        const candidates = checkIns?.candidates.filter(c => c.userId === person.id) ?? []
        const checkInsByDay = candidates.length ? assignPunches(candidates.map(c => ({
            id: c.key, at: c.local, direction: null, fromTask: true,
        })), expected) : null
        const employed = employmentSpans(person.EmploymentEvent as any)
        const suspended = suspensionSpans(person.EmploymentEvent as any)
        const leaveDays = new Set<string>()
        for (const l of leave.filter(l => l.userId === person.id)) {
            const start = toDateString(l.date), end = l.endDate ? toDateString(l.endDate) : start
            for (let d = start; d <= end; d = addDays(d, 1)) leaveDays.add(d)
        }
        // Each date's approved mission. They can't overlap once asked for (§6.10); should two
        // somehow, a mission by days, which reads the whole day, comes first.
        const missionOn = new Map<string, DayMission>()
        for (const m of missions.filter(m => m.userId === person.id)) {
            const start = toDateString(m.startDate), end = toDateString(m.endDate)
            for (let d = start; d <= end; d = addDays(d, 1)) {
                if (m.kind === "DAYS") missionOn.set(d, "DAYS")
                else if (m.hoursPart && !missionOn.has(d)) missionOn.set(d, m.hoursPart)
            }
        }

        const inputs: (PricingInput & { plan: { expected: ExpectedDay; scheduleId: string | null }; policyId: string | null })[] = []
        for (let date = from; date <= through; date = addDays(date, 1)) {
            const noon = localToInstant(`${date}T12:00:00`, tz)
            const dayStart = localToInstant(`${date}T00:00:00`, tz)
            const nextStart = localToInstant(`${addDays(date, 1)}T00:00:00`, tz)
            // The rules payroll's employment timeline uses (review on
            // #13): a day employment touches at all is a working day of
            // theirs, and only a whole day suspended is a suspended day.
            const touches = (s: { from: Date; to: Date | null }) => s.from < nextStart && (s.to === null || s.to > dayStart)
            const covers = (s: { from: Date; to: Date | null }) => s.from <= dayStart && (s.to === null || s.to >= nextStart)
            // Before their first day or after their last, a person has no attendance.
            if (person.EmploymentEvent.length > 0 && !employed.some(touches)) continue
            const plan = plans.get(date)!
            // The version in force that day, or the simulator's draft: its window for scans close
            // together, and its threshold for a departure to confirm (§6.9).
            const policy = policyOn(policies, date)
            const onLeave = leaveDays.has(date), isSuspended = suspended.some(covers)
            const punchesForDay = grouped.get(date) ?? []
            const day = measureDay({
                date, expected: plan.expected, punches: punchesForDay,
                onLeave, suspended: isSuspended,
                permissions: permissions.filter(p => p.userId === person.id && toDateString(p.date) === date),
                excused: excusedOn(person.id, date),
                windowMinutes: policy?.body.scanWindowMinutes,
                departureThresholdMinutes: policy?.body.departureThresholdMinutes,
                departureConfirmed: departureConfirmedOn(person.id, date),
                incomplete: incompleteOn(person.id, date),
                mission: missionOn.get(date),
            })
            if (checkIns) {
                if (checkInsByDay && !onLeave && !isSuspended && !missionOn.has(date)
                    && plan.expected.kind !== "HOLIDAY" && plan.expected.kind !== "REST") {
                    for (const candidate of checkInsByDay.get(date) ?? []) {
                        // An earlier scan can replace the last scan inside
                        // the grouping window. Compare the actual boundaries.
                        const measured = debounce(
                            [...punchesForDay, candidate].sort((a, b) => a.at.localeCompare(b.at)), policy?.body.scanWindowMinutes,
                        )
                        const movesBoundary = measured[0]?.at !== day.firstIn
                            || (measured.length > 1 ? measured.at(-1)!.at : null) !== day.lastOut
                        checkIns.days.push({ key: candidate.id, date, movesBoundary })
                    }
                }
                continue
            }
            const decision = decisions.find(o => o.userId === person.id && toDateString(o.date) === date)
            const rate = rateAt(person.SalaryChange as any, noon)
            const base = plan.schedule ? versionOn(plan.schedule.versions, date) : null
            inputs.push({
                day, plan, policyId: policy?.id ?? null,
                policy: policy?.body ?? null,
                monthlyMinor: rate ? toMinor(Number(rate.monthlyAmount)) : null,
                daysInMonth: daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7))),
                paidMinutes: paidMinutesOf(plan.expected, base),
                overtimeDecision: decision && decision.status !== "PENDING" && decision.status !== "CANCELLED"
                    ? { status: decision.status, minutes: decision.approvedMinutes } : null,
                // The allowance follows the approved mission, not how the day read (§6.10, PR 287): a rest
                // day of a mission by days has it too. Leave and a suspension come before a mission, as they
                // do when the day is read, a rest day inside the leave included.
                mission: onLeave || isSuspended ? null : missionOn.get(date) ?? null,
            })
        }

        const priced = priceMonth(inputs)
        for (const [i, d] of priced.entries()) {
            const { plan, policyId } = inputs[i]
            const e = plan.expected
            const row = {
                status: d.status,
                scheduleId: plan.scheduleId,
                scheduleVersionId: "versionId" in e ? e.versionId : null,
                overrideId: e.kind === "WORK" ? e.overrideId : null,
                policyId,
                expectedStartMinutes: e.kind === "WORK" ? e.hours.startMinutes : null,
                expectedEndMinutes: e.kind === "WORK" ? e.hours.endMinutes : null,
                breakMinutes: e.kind === "WORK" ? e.hours.breakMinutes : null,
                punchCount: d.punchCount,
                firstInAt: d.firstIn ? wallClock(d.firstIn) : null,
                lastOutAt: d.lastOut ? wallClock(d.lastOut) : null,
                workedMinutes: d.workedMinutes, lateMinutes: d.lateMinutes, earlyLeaveMinutes: d.earlyLeaveMinutes,
                overtimeMinutes: d.overtimeMinutes, excusedMinutes: d.excusedMinutes,
                deductionDays: new Prisma.Decimal(d.deductionDays),
                deductionMinor: d.deductionMinor, overtimeStatus: d.overtimeStatus, overtimeMinor: d.overtimeMinor,
                breakdown: {
                    lateness: d.lateness, earlyLeave: d.earlyLeave, absenceDays: d.absenceDays, unpriced: d.unpriced,
                    excusedAbsence: d.excusedAbsence,
                    // Said on the person's own day (PR 275); left out where nothing was settled.
                    ...(d.settled ? { settled: d.settled } : {}),
                    // Which mission read the day (§6.10, PR 281); left out where none did.
                    ...(d.mission ? { mission: d.mission } : {}),
                    minor: d.deductionParts,
                    holiday: e.kind === "HOLIDAY" ? e.holiday.name : null,
                } as Prisma.InputJsonValue,
            }
            out.push({
                userId: person.id, date: d.date,
                // The date's mission allowance (§6.10, PR 287), always written: a mission cancelled takes it back.
                row: { ...row, missionAllowanceMinor: d.missionAllowanceMinor },
                // Hashed only where there is one, so a day without it keeps the hash it had before
                // the allowance was kept, and isn't written again for nothing.
                inputsHash: hashOf({ ...row, deductionDays: d.deductionDays, ...(d.missionAllowanceMinor ? { missionAllowanceMinor: d.missionAllowanceMinor } : {}) }),
                deductionDays: d.deductionDays, deductionMinor: d.deductionMinor, overtimeMinor: d.overtimeMinor,
                missionAllowanceMinor: d.missionAllowanceMinor,
            })
        }
    }
    return { from, through, days: out }
}

/**
 * A month whose payroll is approved, derived again and set beside what was
 * paid (§12.3): every day whose money would now differ is recorded — opened,
 * kept current, reopened if it changes again after being settled — and a day
 * that has come back to what was paid closes its record. Nothing paid is
 * rewritten. Only for a month whose payslips carried attendance: otherwise
 * attendance took nothing from anybody, and there is nothing to settle.
 *
 * A day's money is its deduction, its overtime and its mission allowance
 * (§6.10, decisions 16 and 25, PR 289): a mission approved after the month
 * was paid is owed its allowance, and a paid one cancelled owes it back.
 * The allowance is compared only for those the run paid: someone it left
 * out, or with no payslip in it, was paid none, and that is no change.
 *
 * Nor once the month's punches may have been deleted (§15): derived without
 * them, everyone in it would read as absent, and as owing that back. What was
 * recorded before stays as it is.
 */
async function recordDiscrepancies(tx: Prisma.TransactionClient, companyId: string, month: string, tz: string, today: string, userIds?: readonly string[]): Promise<number> {
    // Whether this payroll month's payslips carried attendance, as approved —
    // not today's setting, which may since have moved.
    const run = await tx.payrollRun.findFirst({
        where: { companyId, year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)), status: { in: ["APPROVED", "PAID"] }, attendanceIncluded: true },
        select: { id: true, periodStart: true, periodEnd: true },
    })
    if (!run) return 0
    const scope = userIds ? { userId: { in: [...userIds] } } : {}
    // The days it paid: its period, as it kept it (LATER_CHANGES_PLAN.md §7.10,
    // PR 430), the calendar month for a run approved before; derived from
    // the calendar months that holds, one after another.
    const from = run.periodStart ? toDateString(run.periodStart) : `${month}-01`
    const to = run.periodEnd ? toDateString(run.periodEnd) : monthEnd(month)
    if (await AttendancePunchRetentionService.mayBeGone(tx, companyId, from.slice(0, 7), today)) return 0
    const range = { gte: wallClock(`${from}T00:00:00`), lte: wallClock(`${to}T00:00:00`) }
    const derived = { days: [] as DerivedDay[] }
    for (const m of [...new Set([from.slice(0, 7), to.slice(0, 7)])]) {
        derived.days.push(...(await deriveMonth(tx, companyId, m, tz, today, userIds)).days.filter(d => d.date >= from && d.date <= to))
    }
    const paid = await tx.attendanceDay.findMany({ where: { companyId, ...scope, date: range }, select: { userId: true, date: true, status: true, deductionMinor: true, overtimeMinor: true, missionAllowanceMinor: true } })
    const recorded = await tx.attendanceDiscrepancy.findMany({ where: { companyId, ...scope, date: range } })
    // Whose allowance the run paid: those with a payslip in it, not left out.
    const paidPeople = new Set((await tx.payslip.findMany({ where: { payrollRunId: run.id, excluded: false, ...scope }, select: { userId: true } })).map(p => p.userId))
    const paidBy = (userId: string, minor: number) => (paidPeople.has(userId) ? minor : 0)
    const now = new Map(derived.days.map(d => [`${d.userId}:${d.date}`, d]))
    const was = new Map(paid.map(d => [`${d.userId}:${toDateString(d.date)}`, d]))
    // Per day: the open difference, if any, and the last one settled.
    const opened = new Map<string, (typeof recorded)[number]>()
    const settled = new Map<string, (typeof recorded)[number]>()
    for (const d of recorded) {
        const key = `${d.userId}:${toDateString(d.date)}`
        if (!d.resolvedAt) opened.set(key, d)
        else if (!settled.has(key) || settled.get(key)!.resolvedAt! < d.resolvedAt) settled.set(key, d)
    }
    let differing = 0
    for (const key of new Set([...now.keys(), ...was.keys(), ...settled.keys()])) {
        const [userId, date] = key.split(":")
        const n = now.get(key), w = was.get(key), r = opened.get(key), s = settled.get(key)
        const current = { deduction: n?.deductionMinor ?? 0, overtime: n?.overtimeMinor ?? 0, allowance: paidBy(userId, n?.missionAllowanceMinor ?? 0), status: n ? String(n.row.status) : null }
        // The allowance the day was frozen with: what a difference recorded before the allowance was carried is measured from.
        const frozen = paidBy(userId, w?.missionAllowanceMinor ?? 0)
        if (r) {
            // Only while still open. Resolution doesn't wait for this month's lock, so one settled since it was
            // read is history, kept as it was settled; the day is then measured from it below, as from any
            // settled one (review on #16).
            const open = { id: r.id, resolvedAt: null }
            const paidAllowance = r.paidAllowanceMinor ?? frozen
            const back = current.deduction === r.paidDeductionMinor && current.overtime === r.paidOvertimeMinor && current.allowance === paidAllowance
            const moved = r.nowDeductionMinor !== current.deduction || r.nowOvertimeMinor !== current.overtime || (r.nowAllowanceMinor ?? paidAllowance) !== current.allowance || r.nowStatus !== current.status
            const { count } = back
                // Back to what was paid or settled: nothing left to settle.
                ? await tx.attendanceDiscrepancy.deleteMany({ where: open })
                : moved
                    ? await tx.attendanceDiscrepancy.updateMany({ where: open, data: { nowDeductionMinor: current.deduction, nowOvertimeMinor: current.overtime, paidAllowanceMinor: paidAllowance, nowAllowanceMinor: current.allowance, nowStatus: current.status } })
                    : { count: 1 }
            if (count > 0) {
                if (!back) differing += 1
                continue
            }
        }
        // What the person has been paid for the day so far: as the payroll
        // paid it, or as last settled since (review on #16) — never the
        // original once a settlement has moved it.
        const last = r ?? s
        const base = last ? { deduction: last.nowDeductionMinor, overtime: last.nowOvertimeMinor, allowance: last.nowAllowanceMinor ?? frozen, status: last.nowStatus ?? "NONE" }
            : { deduction: w?.deductionMinor ?? 0, overtime: w?.overtimeMinor ?? 0, allowance: frozen, status: w?.status ?? "NONE" }
        if (base.deduction === current.deduction && base.overtime === current.overtime && base.allowance === current.allowance) continue
        differing += 1
        // New, or changed again after being settled: a new one, the settled one kept as it was.
        await tx.attendanceDiscrepancy.create({
            data: {
                companyId, userId, date: wallClock(`${date}T00:00:00`), payrollRunId: run.id,
                paidDeductionMinor: base.deduction, paidOvertimeMinor: base.overtime, paidStatus: base.status,
                nowDeductionMinor: current.deduction, nowOvertimeMinor: current.overtime, nowStatus: current.status,
                paidAllowanceMinor: base.allowance, nowAllowanceMinor: current.allowance,
            },
        })
    }
    return differing
}

export class AttendanceEngineService {
    /**
     * Rebuilds one month's days for a company — everyone, or only these
     * people. Takes the company-month lock first (§12.1), so it cannot cross
     * the payroll approval that freezes the month, nor another recompute.
     */
    static async recomputeMonth(companyId: string, month: string, userIds?: readonly string[]): Promise<RecomputeResult> {
        if (!MONTH.test(month)) throw new Error("INVALID_MONTH")
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
        if (!company) throw new Error("COMPANY_NOT_FOUND")
        const tz = company.timezone
        const today = calendarDateStr(new Date(), tz)
        const result: RecomputeResult = { month, locked: false, derived: 0, written: 0, removed: 0 }

        return prisma.$transaction(async tx => {
            // A calendar month's days belong to its own payroll month up to its
            // close, and to the next one's after it (LATER_CHANGES_PLAN.md
            // §7.10, PR 430): both locks, and either may be approved.
            const after = nextMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))
            const nextKey = monthKeyOf(after.year, after.month)
            await lockMonths(tx, companyId, [month, nextKey])
            const locked = await lockedMonths(tx, companyId, [month, nextKey])
            if (locked.size > 0) {
                // The frozen days stay as they were paid; what has changed since
                // is recorded for an adjustment instead (§12.3).
                let discrepancies = 0
                for (const m of [...locked].sort()) discrepancies += await recordDiscrepancies(tx, companyId, m, tz, today, userIds)
                const close = (await PayrollPeriodService.closes(tx, companyId, [{ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) }])).get(month)
                const allFrozen = locked.has(month) && (locked.has(nextKey) || close === monthEnd(month))
                if (allFrozen) return { ...result, locked: true, discrepancies }
                // The days after the close, the next month's, are rebuilt;
                // a frozen day never is.
                return { ...await this.recomputeMonthIn(tx, companyId, month, tz, today, userIds), discrepancies }
            }
            return this.recomputeMonthIn(tx, companyId, month, tz, today, userIds)
        }, { timeout: 120_000 })
    }

    /**
     * Rebuilds one month's days inside a transaction that already holds the
     * month's lock and knows the month is open — payroll approval's, which
     * recomputes as its last word before the month freezes (§12.1).
     */
    /**
     * The mission allowance one person's days earn, derived as they stand and
     * writing nothing: for days a payroll froze without paying them, which
     * cleared it (stampDays), counted in their settlement (Codex review on
     * PR 430). Days up to yesterday, as the engine derives them.
     */
    static async derivedAllowance(db: Prisma.TransactionClient, companyId: string, userId: string, dates: readonly string[], tz: string): Promise<number> {
        const today = calendarDateStr(new Date(), tz)
        const wanted = new Set(dates)
        let minor = 0
        for (const month of [...new Set(dates.map(d => d.slice(0, 7)))].sort()) {
            for (const d of (await deriveMonth(db, companyId, month, tz, today, [userId])).days) {
                if (d.userId === userId && wanted.has(d.date)) minor += d.missionAllowanceMinor
            }
        }
        return minor
    }

    /**
     * Yesterday and today as they stand, for Home (LATER_CHANGES_PLAN.md
     * §7.74): read as every day is, schedule, leave, missions, permission
     * hours and all, but today isn't over, so its ABSENT is no punch yet and
     * its INCOMPLETE an arrival with no departure yet. Nothing is written.
     */
    static async liveDays(companyId: string, today: string, tz: string, userIds?: readonly string[]): Promise<LiveDay[]> {
        const { days } = await deriveMonth(prisma, companyId, today.slice(0, 7), tz, today, userIds, undefined, undefined, { from: addDays(today, -1), through: today })
        return days.map(({ userId, date, row }) => ({
            userId, date, status: row.status as DayStatus,
            firstIn: row.firstInAt ? wallClockText(row.firstInAt as Date) : null,
            lastOut: row.lastOutAt ? wallClockText(row.lastOutAt as Date) : null,
            punches: row.punchCount ?? 0, lateMinutes: row.lateMinutes ?? 0,
            endMinutes: row.expectedEndMinutes ?? null,
        }))
    }

    /** Uses the same calendar, punch assignment and boundaries as payroll's attendance days. */
    static async taskCheckInDays(
        tx: Prisma.TransactionClient, companyId: string, tz: string, from: string, to: string,
        candidates: readonly TaskCheckIn[],
    ): Promise<CheckInDay[]> {
        if (!candidates.length || from > to) return []
        const days: CheckInDay[] = []
        const users = [...new Set(candidates.map(c => c.userId))]
        for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = addDays(monthEnd(month), 1).slice(0, 7)) {
            await deriveMonth(tx, companyId, month, tz, addDays(to, 1), users, undefined, { candidates, from, days })
        }
        return days.filter(day => day.date >= from && day.date <= to)
    }

    /**
     * Overtime that starts waiting for a decision, as found here, is told to
     * whoever decides it (§6.4), or left in `held` for a caller about to
     * settle it itself, which then tells what still waits.
     */
    static async recomputeMonthIn(tx: Prisma.TransactionClient, companyId: string, month: string, tz: string, today: string, userIds?: readonly string[], held?: OvertimeWaiting[]): Promise<RecomputeResult> {
        const result: RecomputeResult = { month, locked: false, derived: 0, written: 0, removed: 0 }
        {
            const derived = await deriveMonth(tx, companyId, month, tz, today, userIds)
            const scope = userIds ? { userId: { in: [...userIds] } } : {}
            const existing = await tx.attendanceDay.findMany({
                where: { companyId, ...scope, date: { gte: wallClock(`${month}-01T00:00:00`), lte: wallClock(`${monthEnd(month)}T00:00:00`) } },
                select: { id: true, userId: true, date: true, status: true, overtimeStatus: true, inputsHash: true, lockedByPayrollRunId: true, lockedBySettlementId: true },
            })
            const stored = new Map(existing.map(e => [`${e.userId}:${toDateString(e.date)}`, e]))
            const keep = new Set<string>()
            const recent = addDays(today, -NOTIFY_RECENT_DAYS)
            const waiting: OvertimeWaiting[] = []
            for (const d of derived.days) {
                const key = `${d.userId}:${d.date}`
                keep.add(key)
                result.derived += 1
                const was = stored.get(key)
                // Frozen by a payroll, or by the final settlement that counted it (Codex review on PR 430).
                if (was?.lockedByPayrollRunId || was?.lockedBySettlementId || was?.inputsHash === d.inputsHash) continue
                const saved = await tx.attendanceDay.upsert({
                    where: { companyId_userId_date: { companyId, userId: d.userId, date: wallClock(`${d.date}T00:00:00`) } },
                    create: { companyId, userId: d.userId, date: wallClock(`${d.date}T00:00:00`), ...d.row, inputsHash: d.inputsHash },
                    update: { ...d.row, inputsHash: d.inputsHash, derivedAt: new Date() },
                    select: { id: true },
                })
                result.written += 1
                if (overtimeStartsWaiting(was?.overtimeStatus, d.row.overtimeStatus, d.date, today)) waiting.push({ id: saved.id, userId: d.userId, date: d.date })
                // A recent day that has just become absent, incomplete or a departure to confirm is
                // told to the person, once: a rebuild that finds it so already says nothing (§13.4).
                // Never a mission day, of any kind (§6.10, decision 17, PR 281).
                const status = d.row.status as string
                const notice = DAY_NOTICE.get(status)
                const onMission = !!(d.row.breakdown as { mission?: DayMission }).mission
                if (notice && !onMission && was?.status !== status && d.date >= recent) {
                    await NotificationService.notify(d.userId, "ATTENDANCE_DAY", {
                        key: notice,
                        params: { date: { date: `${d.date}T00:00:00.000Z` } },
                    }, ATTENDANCE_PAGE, tx)
                }
            }

            // Days no longer derived — before the first punch, outside employment — go.
            const stale = existing.filter(e => !keep.has(`${e.userId}:${toDateString(e.date)}`) && !e.lockedByPayrollRunId && !e.lockedBySettlementId).map(e => e.id)
            if (stale.length > 0) result.removed = (await tx.attendanceDay.deleteMany({ where: { id: { in: stale } } })).count
            if (held) held.push(...waiting)
            else await tellOvertimeWaits(tx, companyId, waiting)
            return result
        }
    }

    /**
     * The rule simulator (§6.7): "under this rule, that month would have
     * been…". The month's days are derived twice — under the policy versions
     * in force and under the draft, which stands in for all of them — and
     * compared per person: days deducted, the deduction and the overtime pay.
     * Nothing is written, and no lock is taken: it reads, as the days screen
     * does, and a locked month can be simulated like any other, until its
     * punches may have been deleted (§15).
     */
    static async simulate(companyId: string, month: string, draft: PolicyBody) {
        if (!MONTH.test(month)) throw new Error("INVALID_MONTH")
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
        if (!company) throw new Error("COMPANY_NOT_FOUND")
        const today = calendarDateStr(new Date(), company.timezone)
        if (await AttendancePunchRetentionService.mayBeGone(prisma, companyId, month, today) && (await lockedMonths(prisma, companyId, [month])).size > 0) throw new Error("PUNCHES_NOT_KEPT")
        const [current, proposed] = await Promise.all([
            deriveMonth(prisma, companyId, month, company.timezone, today),
            deriveMonth(prisma, companyId, month, company.timezone, today, undefined, draft),
        ])
        type Sum = { deductionDays: number; deductionMinor: number; overtimeMinor: number; days: number }
        const zero = (): Sum => ({ deductionDays: 0, deductionMinor: 0, overtimeMinor: 0, days: 0 })
        const byPerson = new Map<string, { current: Sum; draft: Sum }>()
        const add = (days: DerivedDay[], side: "current" | "draft") => {
            for (const d of days) {
                const entry = byPerson.get(d.userId) ?? { current: zero(), draft: zero() }
                const sum = entry[side]
                sum.deductionDays = Math.round((sum.deductionDays + d.deductionDays) * 10_000) / 10_000
                sum.deductionMinor += d.deductionMinor
                sum.overtimeMinor += d.overtimeMinor
                sum.days += 1
                byPerson.set(d.userId, entry)
            }
        }
        add(current.days, "current")
        add(proposed.days, "draft")
        const names = await prisma.user.findMany({ where: { id: { in: [...byPerson.keys()] } }, select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } })
        // Each in Arabic too where they have it, for the screen's language (LATER_CHANGES_PLAN.md §3.1, step 8k, PR 422).
        const nameOf = new Map(names.map(u => [u.id, { name: `${u.firstName} ${u.lastName}`.trim(), nameAr: nameInArabic(u) }]))
        const people = [...byPerson].map(([userId, v]) => ({ userId, name: nameOf.get(userId)?.name ?? "", nameAr: nameOf.get(userId)?.nameAr ?? null, ...v }))
            .sort((a, b) => (b.draft.deductionMinor - b.current.deductionMinor) - (a.draft.deductionMinor - a.current.deductionMinor) || a.name.localeCompare(b.name))
        const total = (side: "current" | "draft") => people.reduce((s, p) => ({
            deductionDays: Math.round((s.deductionDays + p[side].deductionDays) * 10_000) / 10_000,
            deductionMinor: s.deductionMinor + p[side].deductionMinor,
            overtimeMinor: s.overtimeMinor + p[side].overtimeMinor,
            days: s.days + p[side].days,
        }), zero())
        return { month, from: current.from, through: current.through, people, totals: { current: total("current"), draft: total("draft") } }
    }

    /**
     * What some dates are for some people, and the policy in force on each
     * date: the same inputs the engine measures them against, read for a few
     * days rather than a month. Today's day isn't derived until tomorrow, so
     * a check-in that wants to say "you're late", and the no-check-in
     * reminder, ask here. The company's schedules, holidays and policy are
     * read once, however many people. Inside a transaction, through it: a
     * query on another connection meanwhile could wait for good on a pool
     * the transactions hold (review on #49).
     */
    static async plansFor(companyId: string, userIds: readonly string[], dates: readonly string[], db: Prisma.TransactionClient = prisma): Promise<{
        plans: Map<string, Map<string, ExpectedDay>>
        policyOn: (date: string) => PolicyBody | null
    }> {
        const sorted = [...dates].sort()
        const span = { gte: wallClock(`${sorted[0]}T00:00:00`), lte: wallClock(`${sorted.at(-1)}T00:00:00`) }
        const [schedules, assignments, defaults, central, exclusions, own, policies, publicChanges] = await Promise.all([
            db.workSchedule.findMany({ where: { companyId }, include: SCHEDULE_INCLUDE }),
            db.userSchedule.findMany({ where: { userId: { in: [...userIds] }, schedule: { companyId } }, select: { userId: true, scheduleId: true, effectiveFrom: true } }),
            db.scheduleDefault.findMany({ where: { companyId }, select: { scheduleId: true, effectiveFrom: true } }),
            db.publicHoliday.findMany({ where: { country: "EG", date: span } }),
            db.companyHolidayExclusion.findMany({ where: { companyId }, select: { publicHolidayId: true } }),
            db.companyHoliday.findMany({ where: { companyId, date: span } }),
            AttendancePolicyService.versions(companyId, db),
            db.publicHolidaysChange.findMany({ where: { companyId }, select: { effectiveFrom: true, apply: true } }),
        ])
        const bySchedule = new Map(schedules.map(s => [s.id, serializeSchedule(s)]))
        const defaultChanges = defaults.map(d => ({ scheduleId: d.scheduleId, effectiveFrom: toDateString(d.effectiveFrom) }))
        const holidays = observedHolidays(
            central.map(h => ({ id: h.id, date: toDateString(h.date), name: h.name })),
            new Set(exclusions.map(e => e.publicHolidayId)),
            own.map(h => ({ id: h.id, date: toDateString(h.date), name: h.name, isPaid: h.isPaid })),
            sorted[0], sorted.at(-1)!,
            publicChanges.map(c => ({ effectiveFrom: toDateString(c.effectiveFrom), apply: c.apply })),
        )
        const weeks = policies.map(p => ({ effectiveFrom: p.effectiveFrom, workWeek: p.body.workWeek }))
        const plans = new Map<string, Map<string, ExpectedDay>>()
        for (const userId of userIds) {
            const mine = assignments.filter(a => a.userId === userId).map(a => ({ scheduleId: a.scheduleId, effectiveFrom: toDateString(a.effectiveFrom) }))
            const days = new Map<string, ExpectedDay>()
            for (const date of sorted) {
                const scheduleId = scheduleIdOn(mine, defaultChanges, date)
                const schedule = scheduleId ? bySchedule.get(scheduleId) ?? null : null
                days.set(date, expectedDay({ date, schedule, companyWorkWeek: companyWeekOn(weeks, date), holiday: holidays.get(date) ?? null }))
            }
            plans.set(userId, days)
        }
        return { plans, policyOn: date => policyOn(policies, date)?.body ?? null }
    }

    /** plansFor, for one person, with the lateness rule on each date. */
    static async expectedFor(companyId: string, userId: string, dates: readonly string[]): Promise<{
        plans: Map<string, ExpectedDay>
        latenessOn: (date: string) => PolicyBody["lateness"] | null
    }> {
        const { plans, policyOn } = await this.plansFor(companyId, [userId], dates)
        return { plans: plans.get(userId)!, latenessOn: date => policyOn(date)?.lateness ?? null }
    }

    /** Rebuilds every month from a date's month to today's, skipping locked ones. */
    static async recomputeFrom(companyId: string, fromDate: string, userIds?: readonly string[]): Promise<RecomputeResult[]> {
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
        if (!company) return []
        const today = calendarDateStr(new Date(), company.timezone)
        const floor = reworkFloor(today)
        const start = fromDate < floor ? floor : fromDate
        if (start > today) return []
        const out: RecomputeResult[] = []
        for (const month of monthsBetween(start, today)) out.push(await this.recomputeMonth(companyId, month, userIds))
        return out
    }

    /**
     * After a change to an input: rebuild what it touched, and never let a
     * failure here undo the change itself — the nightly run reconciles.
     */
    static async afterChange(companyId: string, fromDate: string, userIds?: readonly string[]) {
        try {
            await this.recomputeFrom(companyId, fromDate, userIds)
        } catch (error) {
            console.error("[attendance] recompute after change failed", companyId, fromDate, error)
        }
    }

    /**
     * The nightly reconciliation: this month and last, for every company with
     * attendance, and every month a salary or employment change recorded in
     * the two days before the last run that reconciled everything reaches
     * back to — those do not always rebuild as they happen (one written
     * inside another change's transaction cannot), and a backdated correction
     * can reach months ago (review on #13). Counted from the last success, not
     * from now: a run missed or failed leaves its changes to the next, however
     * late (review on #13). One company failing is recorded and the rest go on
     * (review on #13). A contract's start moved moves its rows where they are,
     * so it's found by its log line instead, from the earlier of its two dates
     * (review on PR 425).
     */
    static async reconcileAll(companyIds: readonly string[]) {
        let months = 0
        const failed: { companyId: string; month: string; error: string }[] = []
        const last = await prisma.jobHeartbeat.findUnique({ where: { job: "attendance" }, select: { lastSuccessAt: true } })
        // Run, but never through: nothing is known to be reconciled, so every change, as far back as a rebuild
        // reaches (a year below). Two days from each failed try left out what the first ones missed (review on #49).
        const since = last && !last.lastSuccessAt ? null : new Date(Math.min(Date.now(), last?.lastSuccessAt?.getTime() ?? Date.now()) - 2 * 86_400_000)
        const recent = since ? { createdAt: { gte: since } } : {}
        const moves = await prisma.auditLog.findMany({ where: { ...recent, action: "CONTRACT_START_CHANGED", entityType: "USER" }, select: { entityId: true, details: true } })
        const moved = moves.length === 0 ? [] : await prisma.user.findMany({ where: { id: { in: [...new Set(moves.map(m => m.entityId))] } }, select: { id: true, companyId: true } })
        const companyOf = new Map(moved.map(person => [person.id, person.companyId]))
        for (const companyId of companyIds) {
            try {
                const company = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
                if (!company) continue
                const today = calendarDateStr(new Date(), company.timezone)
                const [salary, employment] = await Promise.all([
                    prisma.salaryChange.findFirst({ where: { ...recent, user: { companyId } }, orderBy: { effectiveFrom: "asc" }, select: { effectiveFrom: true } }),
                    prisma.employmentEvent.findFirst({ where: { ...recent, user: { companyId } }, orderBy: { effectiveFrom: "asc" }, select: { effectiveFrom: true } }),
                ])
                const changed = [
                    ...[salary, employment].flatMap(c => (c ? [calendarDateStr(c.effectiveFrom, company.timezone)] : [])),
                    ...moves.filter(m => companyOf.get(m.entityId) === companyId).flatMap(m => startMovedBetween(m.details)),
                ].sort()[0]
                const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1)
                const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`
                const from = [lastMonth, changed && changed > yearAgo ? changed : changed ? yearAgo : lastMonth].sort()[0]
                for (const month of monthsBetween(from, today)) {
                    try {
                        await this.recomputeMonth(companyId, month)
                        months += 1
                    } catch (error) {
                        failed.push({ companyId, month, error: error instanceof Error ? error.message : String(error) })
                    }
                }
            } catch (error) {
                failed.push({ companyId, month: "", error: error instanceof Error ? error.message : String(error) })
            }
        }
        if (failed.length > 0) console.error("[attendance] reconciliation failures", failed)
        return { companies: companyIds.length, months, failed }
    }

    /** Days between two dates for the people the viewer sees. */
    static async days(companyId: string, query: { from: string; to: string; userId?: string | null }, visible: import("./attendance-punch.service").Visibility, limit = DAY_LIST_LIMIT) {
        const rows = await prisma.attendanceDay.findMany({
            where: {
                companyId,
                date: { gte: wallClock(`${query.from}T00:00:00`), lte: wallClock(`${query.to}T00:00:00`) },
                ...(query.userId ? { userId: query.userId } : {}),
                ...(visible.kind === "TEAM" ? { user: { OR: [{ teamLeaderId: visible.leaderId }, { id: visible.leaderId }] } } : visible.kind === "OWN" ? { userId: visible.userId } : {}),
            },
            // Date, then person: a list cut short always drops the same rows (review on #13).
            orderBy: [{ date: "desc" }, { userId: "asc" }],
            take: limit,
            omit: { inputsHash: true },
            include: { user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true } } },
        })
        const approved = await approvedMinutesOf(companyId, rows)
        return rows.map(({ user, date, firstInAt, lastOutAt, deductionDays, ...r }) => ({
            ...r,
            date: toDateString(date),
            // How much of the day's overtime a decision approved, where the policy pays only what's approved.
            overtimeApprovedMinutes: approved.get(`${r.userId}:${toDateString(date)}`) ?? null,
            firstIn: firstInAt ? wallClockText(firstInAt) : null,
            lastOut: lastOutAt ? wallClockText(lastOutAt) : null,
            deductionDays: Number(deductionDays),
            name: `${user.firstName} ${user.lastName}`.trim(),
            // Whose, in Arabic too where they have it (LATER_CHANGES_PLAN.md §3.1, step 8h, PR 419).
            nameAr: nameInArabic(user),
            teamLeaderId: user.teamLeaderId,
        }))
    }
}

/**
 * What decisions approved of these days' overtime, by person and date
 * (ATTENDANCE_PLAN.md §13.1), so a day approved in part says so. Only on a
 * date whose policy pays approved overtime alone: on any other, all of it is
 * paid, whatever an older decision said.
 */
async function approvedMinutesOf(companyId: string, days: { userId: string; date: Date; overtimeStatus: string }[]): Promise<Map<string, number>> {
    const approved = days.filter(d => d.overtimeStatus === "APPROVED")
    if (approved.length === 0) return new Map()
    const [decisions, versions] = await Promise.all([
        prisma.overtimeApproval.findMany({
            where: {
                companyId, status: "APPROVED",
                userId: { in: [...new Set(approved.map(d => d.userId))] },
                date: { in: [...new Map(approved.map(d => [toDateString(d.date), d.date])).values()] },
            },
            select: { userId: true, date: true, approvedMinutes: true },
        }),
        AttendancePolicyService.versions(companyId),
    ])
    return new Map(decisions
        .filter(d => paysOnlyApproved(versions, toDateString(d.date)))
        .map(d => [`${d.userId}:${toDateString(d.date)}`, d.approvedMinutes]))
}
