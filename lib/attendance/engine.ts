import type { ExpectedDay } from "./calendar"
import { DEFAULT_DEPARTURE_THRESHOLD_MINUTES, DEFAULT_SCAN_WINDOW_MINUTES, dayFractionFor, type DeductionRule, type PolicyBody } from "./policy"

/**
 * The derivation engine (ATTENDANCE_PLAN.md §11): from what each day was meant
 * to be and the punches that arrived, what each day was — and then, over the
 * month in order, what it costs. Pure: the recompute service loads the inputs
 * and stores the outputs, so every rule here can be read and tested alone.
 *
 * Measured facts and priced outcomes are kept apart (§11). Measuring a day
 * needs only that day; pricing needs the month, because free occurrences,
 * escalation and the monthly cap depend on what came before.
 *
 * A day is read first and last (§6.9, round 10, PR 273): its first scan is the
 * arrival and its last the departure, and the scans between are left out.
 * Scans close together are one, within the policy's window. A missing punch
 * is never guessed: a single scan left makes the day INCOMPLETE, shown,
 * measured as far as it goes, priced at nothing until somebody adds the
 * missing one. Nor is a forgotten last scan taken for leaving early: early
 * leave of more than the policy's threshold makes the day TO_CONFIRM, priced
 * at nothing until somebody settles it (PR 274).
 *
 * An approved mission (§6.10, PR 281) changes how a day is read: a mission
 * by days makes a working day MISSION, and one by hours needs only one scan,
 * read as the arrival or the departure as its part of the day says.
 */

/**
 * A punch as the engine reads it: the wall-clock time where it happened, and
 * whether it's a task's check-in (LATER_CHANGES_PLAN.md §7.24), which counts
 * only on a working day.
 */
export type EnginePunch = { id: string; at: string; direction: "IN" | "OUT" | null; fromTask?: boolean }

export type DayStatus =
    | "PRESENT" | "ABSENT" | "INCOMPLETE" | "TO_CONFIRM" | "LEAVE" | "SUSPENDED" | "MISSION"
    | "REST" | "HOLIDAY" | "WORKED_REST_DAY" | "WORKED_HOLIDAY" | "NO_SCHEDULE"

/** Arrivals this long before a shift, and leavings this long after it, still belong to it. */
export const EARLY_MARGIN_MINUTES = 4 * 60
export const LATE_MARGIN_MINUTES = 6 * 60
/** Paid minutes assumed for a day with no shift of its own, to price overtime on a rest day. */
export const FALLBACK_PAID_MINUTES = 8 * 60

const DAY_MS = 86_400_000

/** Days since 1970-01-01 for a "YYYY-MM-DD". */
export function dayNumber(date: string): number {
    return Math.round(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS)
}

/** Seconds since 1970-01-01T00:00 for a wall-clock "YYYY-MM-DDTHH:MM:SS", zone-free. */
export function wallSeconds(local: string): number {
    return Math.round(Date.UTC(
        Number(local.slice(0, 4)), Number(local.slice(5, 7)) - 1, Number(local.slice(8, 10)),
        Number(local.slice(11, 13)), Number(local.slice(14, 16)), Number(local.slice(17, 19) || 0),
    ) / 1000)
}

/** The planned shift of a working day, in seconds on the same zone-free clock. */
function shiftOf(date: string, expected: ExpectedDay): { start: number; end: number } | null {
    if (expected.kind !== "WORK") return null
    const base = dayNumber(date) * 86_400
    return { start: base + expected.hours.startMinutes * 60, end: base + expected.hours.endMinutes * 60 }
}

/**
 * Which date each punch belongs to: the working day whose shift (with its
 * margins) contains it, the nearest shift when two windows overlap, else the
 * calendar date it fell on. This is what keeps a night shift's 05:58 check-out
 * on the night it started (§11: grouped by shift instance).
 */
export function assignPunches(punches: readonly EnginePunch[], plans: ReadonlyMap<string, ExpectedDay>): Map<string, EnginePunch[]> {
    const shifts = [...plans].flatMap(([date, expected]) => {
        const s = shiftOf(date, expected)
        return s ? [{ date, ...s }] : []
    })
    const out = new Map<string, EnginePunch[]>()
    for (const punch of punches) {
        const t = wallSeconds(punch.at)
        let best: { date: string; distance: number } | null = null
        for (const s of shifts) {
            if (t < s.start - EARLY_MARGIN_MINUTES * 60 || t > s.end + LATE_MARGIN_MINUTES * 60) continue
            const distance = t < s.start ? s.start - t : t > s.end ? t - s.end : 0
            if (!best || distance < best.distance) best = { date: s.date, distance }
        }
        const date = best?.date ?? punch.at.slice(0, 10)
        out.set(date, [...(out.get(date) ?? []), punch])
    }
    for (const list of out.values()) list.sort((a, b) => wallSeconds(a.at) - wallSeconds(b.at))
    return out
}

/**
 * Drops a scan within the window of the one kept before it (§6.9): two scans
 * on arriving are one arrival, never a day from 08:55 to 08:57. Each scan is
 * measured from the one kept, not from one left out. Input in time order.
 */
export function debounce(punches: readonly EnginePunch[], windowMinutes = DEFAULT_SCAN_WINDOW_MINUTES): EnginePunch[] {
    const kept: EnginePunch[] = []
    for (const p of punches) {
        const last = kept.at(-1)
        if (last && wallSeconds(p.at) - wallSeconds(last.at) < windowMinutes * 60) continue
        kept.push(p)
    }
    return kept
}

export type MeasuredDay = {
    date: string
    status: DayStatus
    punchCount: number
    firstIn: string | null
    lastOut: string | null
    workedMinutes: number
    lateMinutes: number
    earlyLeaveMinutes: number
    overtimeMinutes: number
    /** Minutes of approved permission hours that covered lateness or early leave (§6.6). */
    excusedMinutes: number
    /** A company holiday it does not pay for: a day off, and a day's pay less (review on #13). */
    unpaidHoliday: boolean
    /** An absence somebody excused (§13.1): measured as absent, never charged. */
    excusedAbsence: boolean
    /**
     * A day with one scan somebody settled on the exceptions screen (§6.9,
     * decision 22, PR 275): marked absent, or accepted as it is. Absent while
     * the day has any other number of scans, where the decision counts for nothing.
     */
    settled?: IncompleteSettled
    /**
     * The approved mission that read the day (§6.10, PR 281): by days, or by
     * hours until the end of the day or from its start. Absent where none
     * did: no mission, or a day on leave, suspended, or with no shift for a
     * mission by hours to be late or early for.
     */
    mission?: DayMission
}

/**
 * An approved mission on a day (§6.10, decision 15, PR 281): by days, or by
 * hours until the end of the day (one scan is the arrival, early leave
 * isn't counted) or from its start (one scan is the departure, lateness
 * isn't counted).
 */
export type DayMission = "DAYS" | "TO_END" | "FROM_START"

/** How somebody settled a day with one scan (§6.9, decision 22, PR 275). */
export type IncompleteSettled = "ABSENT" | "AS_IT_IS"

export type PermissionSpan = { type: "LATE_ARRIVAL" | "EARLY_LEAVE" | "MIDDAY"; startMinutes: number; endMinutes: number }

/**
 * The minutes of a stretch of lateness or early leave that approved
 * permissions of one kind cover: only where their times overlap it, so an
 * hour approved for noon excuses nothing of a 09:00 lateness (review on #14).
 * Overlapping permissions count once.
 */
function coveredMinutes(date: string, permissions: readonly PermissionSpan[], type: PermissionSpan["type"], from: number, to: number): number {
    const base = dayNumber(date) * 86_400
    const spans = permissions.filter(p => p.type === type)
        .map(p => [Math.max(from, base + p.startMinutes * 60), Math.min(to, base + p.endMinutes * 60)] as const)
        .filter(([a, b]) => b > a)
        .sort((x, y) => x[0] - y[0])
    let covered = 0, reach = from
    for (const [a, b] of spans) {
        const start = Math.max(a, reach)
        if (b > start) { covered += b - start; reach = b }
    }
    return Math.floor(covered / 60)
}

/**
 * What one day was, from what it was meant to be and its punches.
 *
 * First and last (§6.9, round 10, decision 1): lateness runs from the shift's
 * start to the first scan, early leave from the last scan to the shift's end,
 * the time worked from the first scan to the last, so a break isn't measured,
 * and overtime is the time past the shift's end up to the last scan. Work on
 * a rest day or holiday is all overtime.
 *
 * A departure to confirm (§6.9, decisions 13 and 23, PR 274): early leave,
 * after approved permission hours, of more than the policy's threshold makes
 * the day wait, measured as it is, until its early leave is accepted or
 * excused on the exceptions screen, or its departure scan added.
 *
 * A day with one scan is incomplete until its other scan is added, or
 * somebody settles it (§6.9, decision 22, PR 275): marked absent, it is an
 * absence, its one scan kept; accepted as it is, nothing of it is charged,
 * present on a working day and worked, with no overtime, on a day off. A day
 * off can't be marked absent: nobody was expected.
 *
 * A mission (§6.10, decisions 9, 15 and 23, PR 281), after leave and a
 * suspension. By days: a working day is MISSION, its scans kept and shown
 * and changing nothing; a rest day or holiday stays one, adding no
 * overtime. By hours, on a working day: with no scan it's absent, and one
 * scan is enough, so it's never incomplete. Until the end of the day, the
 * first scan is the arrival and the early leave isn't counted, so the day
 * never waits. From the start of the day, the last scan is the departure
 * and the lateness isn't counted; its early leave waits past the threshold
 * like any day's. Time worked is only measured between two scans.
 */
export function measureDay(input: {
    date: string
    expected: ExpectedDay
    punches: readonly EnginePunch[]
    onLeave: boolean
    suspended: boolean
    /** Approved permission hours that day (P0.6), in minutes from the day's midnight. */
    permissions?: readonly PermissionSpan[]
    /** What somebody excused outright on the exceptions screen (§13.1), whatever its length. */
    excused?: { lateness?: boolean; earlyLeave?: boolean; absence?: boolean }
    /** The policy's window for scans close together (§6.9), 1 to 60 minutes; 5 without a policy. */
    windowMinutes?: number
    /** Early leave longer than this waits to be confirmed (§6.9), 1 to 720 minutes; 120 without a policy. */
    departureThresholdMinutes?: number
    /** Somebody accepted the day's early leave on the exceptions screen (§13.1): charged, and no longer waiting. */
    departureConfirmed?: boolean
    /** How somebody settled the day on the exceptions screen, should it have one scan (PR 275). */
    incomplete?: IncompleteSettled
    /** An approved mission that day (§6.10, PR 281). */
    mission?: DayMission
}): MeasuredDay {
    const { date, expected } = input
    // A task's check-in counts as a fingerprint only on a working day: on a rest day, a holiday,
    // leave or a mission the day is read from its other punches (LATER_CHANGES_PLAN.md §7.24).
    const workingDay = expected.kind !== "REST" && expected.kind !== "HOLIDAY" && !input.onLeave && !input.mission
    const punches = debounce(workingDay ? input.punches : input.punches.filter(p => !p.fromTask), input.windowMinutes)
    const firstIn = punches[0]?.at ?? null
    const lastOut = punches.length >= 2 ? punches.at(-1)!.at : null
    const base: MeasuredDay = {
        date, status: "ABSENT", punchCount: punches.length, firstIn, lastOut,
        workedMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, excusedMinutes: 0,
        unpaidHoliday: false, excusedAbsence: false,
    }
    // From the first scan to the last; nothing to measure with only one.
    const workedMinutes = lastOut ? Math.floor((wallSeconds(lastOut) - wallSeconds(firstIn!)) / 60) : 0
    const single = punches.length === 1
    // Accepted as it is, a day with one scan counts as there, charged nothing (decision 22).
    const asItIs = single && input.incomplete === "AS_IT_IS"

    if (input.suspended) return { ...base, status: "SUSPENDED" }
    if (expected.kind === "NO_SCHEDULE") return { ...base, status: "NO_SCHEDULE", workedMinutes }
    if (expected.kind === "REST" || expected.kind === "HOLIDAY") {
        const off = { ...base, status: expected.kind, unpaidHoliday: expected.kind === "HOLIDAY" && !expected.holiday.isPaid }
        // Inside a mission by days it stays a day off, its scans kept, adding no overtime (decision 9).
        if (input.mission === "DAYS") return { ...off, mission: "DAYS" }
        if (punches.length === 0) return off
        if (asItIs) return { ...base, status: expected.kind === "REST" ? "WORKED_REST_DAY" : "WORKED_HOLIDAY", settled: "AS_IT_IS" }
        if (single) return { ...base, status: "INCOMPLETE" }
        return { ...base, status: expected.kind === "REST" ? "WORKED_REST_DAY" : "WORKED_HOLIDAY", workedMinutes, overtimeMinutes: workedMinutes }
    }
    if (input.onLeave) return { ...base, status: "LEAVE" }
    if (input.mission === "DAYS") return { ...base, status: "MISSION", mission: "DAYS" }
    if (input.mission) return measureMissionHours(input, punches, input.mission)
    if (punches.length === 0) return { ...base, excusedAbsence: !!input.excused?.absence }

    const shift = shiftOf(date, expected)!
    const lateRaw = Math.max(0, Math.floor((wallSeconds(firstIn!) - shift.start) / 60))
    const excusedLate = input.excused?.lateness ? lateRaw
        : Math.min(lateRaw, coveredMinutes(date, input.permissions ?? [], "LATE_ARRIVAL", shift.start, wallSeconds(firstIn!)))
    if (single) {
        // Marked absent, an absence like any other, its one scan kept and its lateness not counted.
        if (input.incomplete === "ABSENT") return { ...base, settled: "ABSENT" }
        if (asItIs) return { ...base, status: "PRESENT", settled: "AS_IT_IS", excusedMinutes: lateRaw }
        return { ...base, status: "INCOMPLETE", lateMinutes: lateRaw - excusedLate, excusedMinutes: excusedLate }
    }

    const out = wallSeconds(lastOut!)
    const earlyRaw = Math.max(0, Math.floor((shift.end - out) / 60))
    const excusedEarly = input.excused?.earlyLeave ? earlyRaw
        : Math.min(earlyRaw, coveredMinutes(date, input.permissions ?? [], "EARLY_LEAVE", out, shift.end))
    // Approved permission hours count first (decision 23); an excuse leaves nothing to wait on.
    const waits = !input.departureConfirmed && earlyRaw - excusedEarly > (input.departureThresholdMinutes ?? DEFAULT_DEPARTURE_THRESHOLD_MINUTES)
    return {
        ...base,
        status: waits ? "TO_CONFIRM" : "PRESENT",
        workedMinutes,
        lateMinutes: lateRaw - excusedLate,
        earlyLeaveMinutes: earlyRaw - excusedEarly,
        // Past the shift's end up to the last scan, from the first if that came after it.
        overtimeMinutes: Math.floor(Math.max(0, out - Math.max(wallSeconds(firstIn!), shift.end)) / 60),
        excusedMinutes: excusedLate + excusedEarly,
    }
}

/**
 * A working day of a mission by hours (§6.10, decisions 15 and 23, PR 281).
 * Until the end of the day, the first scan is the arrival, its lateness
 * counted, and nothing after it is early leave. From the start of the day,
 * the last scan is the departure, its early leave counted and waiting past
 * the threshold, and nothing before it is lateness. Overtime past the
 * shift's end counts either way; one scan measures no time worked.
 */
function measureMissionHours(input: Parameters<typeof measureDay>[0], punches: readonly EnginePunch[], mission: "TO_END" | "FROM_START"): MeasuredDay {
    const { date, expected } = input
    const shift = shiftOf(date, expected)!
    const base: MeasuredDay = {
        date, status: "ABSENT", punchCount: punches.length, firstIn: null, lastOut: null,
        workedMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, excusedMinutes: 0,
        unpaidHoliday: false, excusedAbsence: false, mission,
    }
    if (punches.length === 0) return { ...base, excusedAbsence: !!input.excused?.absence }
    const single = punches.length === 1
    // One scan is the arrival until the end of the day, the departure from its start.
    const firstIn = single && mission === "FROM_START" ? null : punches[0].at
    const lastOut = single && mission === "TO_END" ? null : punches.at(-1)!.at
    const workedMinutes = single ? 0 : Math.floor((wallSeconds(lastOut!) - wallSeconds(firstIn!)) / 60)

    let lateMinutes = 0, earlyLeaveMinutes = 0, overtimeMinutes = 0, excusedMinutes = 0, waits = false
    if (mission === "TO_END") {
        const lateRaw = Math.max(0, Math.floor((wallSeconds(firstIn!) - shift.start) / 60))
        const excusedLate = input.excused?.lateness ? lateRaw
            : Math.min(lateRaw, coveredMinutes(date, input.permissions ?? [], "LATE_ARRIVAL", shift.start, wallSeconds(firstIn!)))
        lateMinutes = lateRaw - excusedLate
        excusedMinutes = excusedLate
    } else {
        const out = wallSeconds(lastOut!)
        const earlyRaw = Math.max(0, Math.floor((shift.end - out) / 60))
        const excusedEarly = input.excused?.earlyLeave ? earlyRaw
            : Math.min(earlyRaw, coveredMinutes(date, input.permissions ?? [], "EARLY_LEAVE", out, shift.end))
        earlyLeaveMinutes = earlyRaw - excusedEarly
        excusedMinutes = excusedEarly
        waits = !input.departureConfirmed && earlyLeaveMinutes > (input.departureThresholdMinutes ?? DEFAULT_DEPARTURE_THRESHOLD_MINUTES)
    }
    if (lastOut) {
        const out = wallSeconds(lastOut)
        overtimeMinutes = Math.floor(Math.max(0, out - Math.max(firstIn ? wallSeconds(firstIn) : shift.end, shift.end)) / 60)
    }
    return {
        ...base, status: waits ? "TO_CONFIRM" : "PRESENT", firstIn, lastOut,
        workedMinutes, lateMinutes, earlyLeaveMinutes, overtimeMinutes, excusedMinutes,
    }
}

// --- Pricing -----------------------------------------------------------------

/** Why a rule charged what it did, in the words the payslip will use (§13.3). */
export type RuleOutcome = {
    minutes: number
    /** The fraction of a day charged, after the monthly rules. */
    days: number
    /** The day's place among the month's occurrences past grace; 0 when within grace. */
    occurrence: number
    note: "WITHIN_GRACE" | "FREE_OCCURRENCE" | "CHARGED" | "ESCALATED" | "CAPPED" | "OFF" | null
}

export type PricedDay = MeasuredDay & {
    lateness: RuleOutcome
    earlyLeave: RuleOutcome
    absenceDays: number
    /** Days deducted in all: lateness + early leave + absence. */
    deductionDays: number
    deductionMinor: number
    /**
     * The deduction by what caused it, in minor units, each rounded on its own
     * so payroll's lines (§12.2) are exact sums of the days and the day's
     * deduction is exactly their sum.
     */
    deductionParts: { lateness: number; earlyLeave: number; absence: number }
    overtimeStatus: "NONE" | "PENDING" | "APPROVED" | "REJECTED" | "NOT_COUNTED"
    overtimeMinor: number
    /**
     * The mission allowance for the date, in minor units (§6.10, PR 287):
     * money added to pay, apart from the deduction and the overtime, and
     * priced on a day that is otherwise unpriced too.
     */
    missionAllowanceMinor: number
    /** Why nothing was priced, when nothing could be. */
    unpriced: "NO_POLICY" | "NO_SALARY" | "INCOMPLETE" | "TO_CONFIRM" | null
}

export type PricingInput = {
    day: MeasuredDay
    /** The policy in force that day; null before the company has one (measured, never priced). */
    policy: PolicyBody | null
    /** The monthly salary in force that day, in minor units; null when there is none. */
    monthlyMinor: number | null
    /** Days in that date's month: a day is a 1/n of that month's salary (lib/payroll.ts). */
    daysInMonth: number
    /** The shift's paid minutes, which an hour of overtime is a fraction of. */
    paidMinutes: number
    /**
     * Somebody's decision on the day's overtime (P0.6): approved for some
     * minutes, or rejected. Read only when the policy requires approval.
     */
    overtimeDecision?: { status: "APPROVED" | "REJECTED"; minutes: number } | null
    /**
     * The approved mission the date's allowance is for (§6.10, PR 287):
     * whatever the day read, since the allowance follows the mission and
     * not the scans, and none on a date the person is on leave or suspended.
     */
    mission?: DayMission | null
}

const roundHalfUp = (v: number) => Math.sign(v) * Math.round(Math.abs(v))
const NO_RULE: RuleOutcome = { minutes: 0, days: 0, occurrence: 0, note: null }

/** Running counts for one rule over a month: occurrences past grace and days charged. */
type Tally = { occurrences: number; charged: number }

function applyRule(rule: DeductionRule, minutes: number, paidMinutes: number, tally: Tally): RuleOutcome {
    if (!rule.enabled) return { minutes, days: 0, occurrence: 0, note: minutes > 0 ? "OFF" : null }
    if (minutes <= rule.graceMinutes) return { minutes, days: 0, occurrence: 0, note: minutes > 0 ? "WITHIN_GRACE" : null }
    tally.occurrences += 1
    const occurrence = tally.occurrences
    if (occurrence <= rule.freePerMonth) return { minutes, days: 0, occurrence, note: "FREE_OCCURRENCE" }
    let days = dayFractionFor(rule, minutes, paidMinutes)
    let note: RuleOutcome["note"] = "CHARGED"
    // Escalation counts the occurrences that are charged, after the free ones.
    if (rule.escalation && occurrence - rule.freePerMonth >= rule.escalation.fromOccurrence) {
        days *= rule.escalation.multiplier
        note = "ESCALATED"
    }
    if (rule.monthlyCapDays !== null && tally.charged + days > rule.monthlyCapDays) {
        days = Math.max(0, rule.monthlyCapDays - tally.charged)
        note = "CAPPED"
    }
    days = Math.round(days * 10_000) / 10_000
    tally.charged += days
    return { minutes, days, occurrence, note }
}

/**
 * A date's mission allowance, in minor units (§6.10, decisions 6, 9 and 12,
 * PR 287): the days its kind of mission pays, times what one day is worth,
 * both by the policy in force that date. One day is the amount typed in,
 * or the person's own day's pay, a 1/n of that date's salary as a deduction
 * is priced, which without a salary is nothing. Rounded on its own, so the
 * month's allowance is the exact sum of its dates. Whether missions can
 * still be asked for doesn't come into it: one approved before counts.
 */
function missionAllowanceOf({ mission, policy, monthlyMinor, daysInMonth }: PricingInput): number {
    if (!mission || !policy) return 0
    const { dayWorth, amountMinor, days, hours } = policy.missions.allowance
    const pays = mission === "DAYS" ? days : hours
    if (pays === 0) return 0
    if (dayWorth === "AMOUNT") return roundHalfUp(amountMinor * pays)
    return monthlyMinor === null ? 0 : roundHalfUp(monthlyMinor / daysInMonth * pays)
}

/**
 * Prices one person's month, its days in date order (§6.3–6.5, §11).
 *
 * Money is computed per day at that day's salary — a day is a 1/n of the
 * monthly salary in force on it, n the month's length, as payroll values days
 * (lib/payroll.ts) — so a deduction from before a mid-month raise is priced at
 * the old salary. Overtime is per hour of the day's paid minutes, times the
 * multiplier for the kind of day; when the policy requires approval it is
 * priced only as far as somebody approved it. A date of an approved mission
 * has its allowance beside them (§6.10, PR 287).
 */
export function priceMonth(days: readonly PricingInput[]): PricedDay[] {
    const lateTally: Tally = { occurrences: 0, charged: 0 }
    const earlyTally: Tally = { occurrences: 0, charged: 0 }
    return [...days].sort((a, b) => a.day.date.localeCompare(b.day.date)).map(input => {
        const { day, policy, monthlyMinor } = input
        const none: PricedDay = {
            ...day, lateness: NO_RULE, earlyLeave: NO_RULE, absenceDays: 0, deductionDays: 0, deductionMinor: 0,
            deductionParts: { lateness: 0, earlyLeave: 0, absence: 0 },
            overtimeStatus: "NONE", overtimeMinor: 0, unpriced: null,
            // Paid whatever follows: the allowance is for the mission, not for how the day read (PR 287).
            missionAllowanceMinor: missionAllowanceOf(input),
        }
        // A day waiting on a punch, or on its departure, is charged nothing until it is settled.
        if (day.status === "INCOMPLETE" || day.status === "TO_CONFIRM") return { ...none, unpriced: day.status }
        if (!policy) return { ...none, unpriced: "NO_POLICY" }

        const lateness = day.status === "PRESENT" ? applyRule(policy.lateness, day.lateMinutes, input.paidMinutes, lateTally) : NO_RULE
        const earlyLeave = day.status === "PRESENT" ? applyRule(policy.earlyLeave, day.earlyLeaveMinutes, input.paidMinutes, earlyTally) : NO_RULE
        // An absence costs the policy's multiplier; an unpaid holiday, one day.
        const absenceDays = day.status === "ABSENT" ? (day.excusedAbsence ? 0 : policy.absence.multiplier) : day.unpaidHoliday ? 1 : 0
        const deductionDays = Math.round((lateness.days + earlyLeave.days + absenceDays) * 10_000) / 10_000

        const ot = policy.overtime
        const countable = ot.enabled && day.overtimeMinutes > 0 && day.overtimeMinutes >= ot.minimumMinutes
        const overtimeStatus: PricedDay["overtimeStatus"] = day.overtimeMinutes === 0 ? "NONE"
            : !countable ? "NOT_COUNTED"
                : ot.requiresApproval ? (input.overtimeDecision?.status ?? "PENDING") : "APPROVED"
        const approved = input.overtimeDecision?.status === "APPROVED" ? input.overtimeDecision.minutes : 0
        const pricedOvertime = !countable ? 0 : ot.requiresApproval ? Math.min(day.overtimeMinutes, approved) : day.overtimeMinutes
        const multiplier = day.status === "WORKED_HOLIDAY" ? ot.multipliers.holiday : day.status === "WORKED_REST_DAY" ? ot.multipliers.restDay : ot.multipliers.workday

        if (monthlyMinor === null) {
            return { ...none, lateness, earlyLeave, absenceDays, deductionDays, overtimeStatus, unpriced: "NO_SALARY" }
        }
        const dayMinor = monthlyMinor / input.daysInMonth
        const parts = {
            lateness: roundHalfUp(dayMinor * lateness.days),
            earlyLeave: roundHalfUp(dayMinor * earlyLeave.days),
            absence: roundHalfUp(dayMinor * absenceDays),
        }
        const paid = input.paidMinutes > 0 ? input.paidMinutes : FALLBACK_PAID_MINUTES
        return {
            ...none, lateness, earlyLeave, absenceDays, deductionDays, overtimeStatus,
            deductionMinor: parts.lateness + parts.earlyLeave + parts.absence,
            deductionParts: parts,
            overtimeMinor: roundHalfUp(dayMinor * (pricedOvertime / paid) * multiplier),
        }
    })
}

/** A day's paid minutes: its shift less the break, or the fallback when it has none. */
export function paidMinutesOf(expected: ExpectedDay, fallback: { startMinutes: number; endMinutes: number; breakMinutes: number } | null): number {
    const h = expected.kind === "WORK" ? expected.hours : fallback
    if (!h) return FALLBACK_PAID_MINUTES
    return Math.max(1, h.endMinutes - h.startMinutes - h.breakMinutes)
}
