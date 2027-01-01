import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { addDays, isDateString, toDateString } from "@/lib/attendance/calendar"
import { AuditLogService } from "./audit-log.service"
import { recomputeAfter } from "./attendance-recompute"
import { LOCK_WAIT, lockDateMonths, lockedMonths, shiftDatesOf } from "./attendance-lock"
import type { Visibility } from "./attendance-punch.service"
import { nameInArabic } from "@/lib/names"
import { ATTENDANCE_PAGE } from "@/lib/attendance-notice-target"
import { leaveOffers, leavesRecorded, undoAbsenceLeave } from "./attendance-absence-leave"
import { UNREVIEWED, unreviewedDays, type UnreviewedDay } from "./attendance-unreviewed"

/**
 * Daily exceptions (ATTENDANCE_PLAN.md §13.1): only what needs a decision —
 * lateness or early leave that counts, absences, days with a punch missing,
 * departures to confirm (§6.9, PR 274), overtime waiting for approval — with
 * what waits on the Requests and
 * Employee numbers tabs counted beside them. Access is the caller's: the
 * route shows what the viewer sees and lets them decide what they correct.
 *
 * A decision is excused (not charged, for a reason) or accepted (the charge
 * stands; the day leaves the list). Excuses are applied when the day is
 * priced (lib/attendance/engine.ts); every decision is audited and can be
 * withdrawn while its month is open. A departure to confirm is settled the
 * same way, as a decision on its early leave: accepted, it is charged by the
 * policy; excused, it isn't; either way the day no longer waits.
 *
 * A day with one scan is settled as a decision on the day itself (§6.9,
 * decision 22, PR 275), each with a reason: accepted, it is marked absent,
 * an absence the policy charges; excused, it is accepted as it is, charged
 * nothing. A day off can only be accepted as it is.
 *
 * All that nobody reviewed can be accepted at once (LATER_CHANGES_PLAN.md §7.85),
 * each a decision of its own, undone as any other.
 *
 * An absence can also be turned into leave (mark-leave,
 * attendance-absence-leave.service.ts): it's under Decided as leave, and
 * undoing it takes the leave back too.
 */

function fail(code: string): never {
    throw new Error(code)
}

const wallClock = (local: string) => new Date(`${local}Z`)
const wallClockText = (d: Date) => d.toISOString().slice(0, 19)

export async function actorOf(tx: Prisma.TransactionClient, actorId: string) {
    const superAdmin = await tx.superAdmin.findUnique({ where: { id: actorId }, select: { id: true } })
    return superAdmin ? { superAdminId: actorId } : { userId: actorId }
}

export async function openMonth(tx: Prisma.TransactionClient, companyId: string, date: string, userId: string) {
    // Its payroll month's, which a day after the close is the next one (LATER_CHANGES_PLAN.md §7.10, PR 430),
    // read once both it can be are locked; and whether their final settlement counted it (Codex review on PR 430).
    const months = await lockDateMonths(tx, companyId, [date], userId)
    if ((await lockedMonths(tx, companyId, months)).size > 0) fail("PAYROLL_MONTH_LOCKED")
}

function visibleWhere(v: Visibility) {
    if (v.kind === "COMPANY") return {}
    if (v.kind === "TEAM") return { user: { OR: [{ teamLeaderId: v.leaderId }, { id: v.leaderId }] } }
    return { userId: v.userId }
}

export type Subject = "LATENESS" | "EARLY_LEAVE" | "ABSENCE" | "INCOMPLETE"
export type DecisionInput = { userId: string; date: string; subject: Subject; outcome: "EXCUSED" | "ACCEPTED"; reason?: string | null }

type Dates = { from: string; to: string; userId?: string | null }

/** What "Deduct all per policy" would take, of each kind, and whether it leaves out days with a request waiting, or the viewer's own. */
export type Deductible = { lateness: number; earlyLeave: number; absence: number; asked: boolean; own: boolean }

/** Of these people's days, those a request that waits is about, as "userId:date": leave, a mission, permission hours, a missing punch or a check-in to review. */
async function daysAsked(db: Prisma.TransactionClient, companyId: string, days: readonly UnreviewedDay[]): Promise<Set<string>> {
    if (days.length === 0) return new Set()
    const userId = { in: [...new Set(days.map(d => d.userId))] }
    const first = days[0].date, last = days[days.length - 1].date
    const date = { gte: wallClock(`${first}T00:00:00`), lte: wallClock(`${last}T00:00:00`) }
    const leave = await db.dayOffRequest.findMany({
        where: { userId, status: "PENDING", date: { lte: date.lte }, OR: [{ endDate: { gte: date.gte } }, { endDate: null, date: { gte: date.gte } }] },
        select: { userId: true, date: true, endDate: true },
    })
    const missions = await db.missionRequest.findMany({
        where: { companyId, userId, status: "PENDING", startDate: { lte: date.lte }, endDate: { gte: date.gte } },
        select: { userId: true, startDate: true, endDate: true },
    })
    const permissions = await db.permissionRequest.findMany({ where: { companyId, userId, status: "PENDING", date }, select: { userId: true, date: true } })
    // A scan can count on the day before or after its own date, as a night shift's does (Codex on PR 682).
    const around = { gte: wallClock(`${addDays(first, -1)}T00:00:00`), lt: wallClock(`${addDays(last, 2)}T00:00:00`) }
    const missing = await db.missingPunchRequest.findMany({
        where: { companyId, userId, status: "PENDING", OR: [{ date }, { claimedAt: around }] }, select: { userId: true, date: true, claimedAt: true },
    })
    const held = await db.attendancePunch.findMany({
        where: { companyId, userId, voidedAt: null, OR: [{ status: "FLAGGED" }, { status: "PENDING_DEVICE", phone: { status: "PENDING" } }], punchAtLocal: around },
        select: { userId: true, punchAtLocal: true },
    })
    const scans = [
        ...missing.map(r => ({ userId: r.userId, local: wallClockText(r.claimedAt) })),
        ...held.flatMap(p => (p.userId ? [{ userId: p.userId, local: wallClockText(p.punchAtLocal) }] : [])),
    ]
    const countOn = await shiftDatesOf(db, companyId, scans)
    const spans = [
        ...leave.map(r => ({ userId: r.userId, from: toDateString(r.date), to: toDateString(r.endDate ?? r.date) })),
        ...missions.map(r => ({ userId: r.userId, from: toDateString(r.startDate), to: toDateString(r.endDate) })),
        ...[...permissions, ...missing].map(r => ({ userId: r.userId, from: toDateString(r.date), to: toDateString(r.date) })),
        ...scans.flatMap((s, i) => countOn[i].map(d => ({ userId: s.userId, from: d, to: d }))),
    ]
    return new Set(days.filter(d => spans.some(s => s.userId === d.userId && s.from <= d.date && s.to >= d.date)).map(d => `${d.userId}:${d.date}`))
}

/**
 * What of these dates nobody reviewed, for the people somebody corrects:
 * what "Deduct all per policy" takes, never their own days, nor a day a
 * request that waits is about, which is decided first.
 */
async function toDeduct(db: Prisma.TransactionClient, companyId: string, query: Dates, corrects: Visibility, actorId: string) {
    const theirs: Prisma.UserWhereInput = corrects.kind === "COMPANY" ? {}
        : corrects.kind === "TEAM" ? { OR: [{ teamLeaderId: corrects.leaderId }, { id: corrects.leaderId }] } : { id: corrects.userId }
    const all = await unreviewedDays(db, companyId, query, { ...(query.userId ? { userId: query.userId } : {}), user: { status: { not: "DELETED" }, ...theirs } })
    const others = all.filter(d => d.userId !== actorId)
    const asked = await daysAsked(db, companyId, others)
    return { take: others.filter(d => !asked.has(`${d.userId}:${d.date}`)), asked: asked.size > 0, own: others.length < all.length }
}

const countOf = (days: readonly UnreviewedDay[]) => ({
    lateness: days.filter(d => d.subject === "LATENESS").length,
    earlyLeave: days.filter(d => d.subject === "EARLY_LEAVE").length,
    absence: days.filter(d => d.subject === "ABSENCE").length,
})

/** The most of each kind one list returns. */
export const EXCEPTION_LIST_LIMIT = 500

export class AttendanceExceptionService {
    /**
     * What needs a decision between two dates, for the people the viewer
     * sees, or one of them (`userId`). `waiting` counts what the other tabs
     * hold for whoever decides it: null where the viewer decides none of it.
     * `leave` says for whom they may turn an absent day into leave: those
     * rows carry what it takes.
     */
    static async list(
        companyId: string,
        query: { from: string; to: string; userId?: string | null },
        visible: Visibility,
        waitingFor: { permissions: Visibility | null; missing: Visibility | null; unmatched: boolean; leave?: (person: { userId: string; teamLeaderId: string | null }) => boolean },
        limit = EXCEPTION_LIST_LIMIT,
    ) {
        const range = { gte: wallClock(`${query.from}T00:00:00`), lte: wallClock(`${query.to}T00:00:00`) }
        const base = { companyId, date: range, ...(query.userId ? { userId: query.userId } : {}), ...visibleWhere(visible) }
        // Decisions first: they are what each kind's list leaves out.
        const decisions = await prisma.attendanceDayDecision.findMany({
            where: base,
            orderBy: [{ date: "desc" }, { decidedAt: "desc" }],
            include: { user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true } } },
        })
        const decided = new Set(decisions.map(d => `${d.userId}:${toDateString(d.date)}:${d.subject}`))
        const decidedOf = (subject: Subject) => decisions.filter(d => d.subject === subject).length

        // One bounded query per kind, filtered in the database (review on
        // #15): a list of the limit, plus the decided days it may have to skip,
        // plus one to know there are more — never every row of two months.
        const kind = (where: Prisma.AttendanceDayWhereInput, extra = 0) => prisma.attendanceDay.findMany({
            where: { ...base, ...where },
            orderBy: [{ date: "desc" }, { userId: "asc" }],
            take: limit + extra + 1,
            omit: { inputsHash: true },
            include: { user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true } } },
        })
        const [lateRows, earlyRows, absentRows, incompleteRows, departureRows, overtimeRows, permissions, missing, unmatched] = await Promise.all([
            kind(UNREVIEWED.LATENESS, decidedOf("LATENESS")),
            kind(UNREVIEWED.EARLY_LEAVE, decidedOf("EARLY_LEAVE")),
            // An absence with no scan: a day with one, marked absent, is under Decided (PR 275).
            kind(UNREVIEWED.ABSENCE, decidedOf("ABSENCE")),
            kind({ status: "INCOMPLETE" }),
            // A decided day no longer waits, so there is nothing to leave out.
            kind({ status: "TO_CONFIRM" }),
            kind({ overtimeStatus: "PENDING" }),
            waitingFor.permissions ? prisma.permissionRequest.count({ where: { companyId, status: "PENDING", ...visibleWhere(waitingFor.permissions) } }) : null,
            waitingFor.missing ? prisma.missingPunchRequest.count({ where: { companyId, status: "PENDING", ...visibleWhere(waitingFor.missing) } }) : null,
            waitingFor.unmatched ? prisma.attendancePunch.count({ where: { companyId, userId: null, voidedAt: null } }) : null,
        ])

        type Row = (typeof lateRows)[number]
        const shape = ({ user, date, firstInAt, lastOutAt, deductionDays, ...d }: Row) => ({
            ...d,
            date: toDateString(date),
            firstIn: firstInAt ? wallClockText(firstInAt) : null,
            lastOut: lastOutAt ? wallClockText(lastOutAt) : null,
            deductionDays: Number(deductionDays),
            name: `${user.firstName} ${user.lastName}`.trim(),
            // Whose, in Arabic too where they have it (LATER_CHANGES_PLAN.md §3.1, step 8i, PR 420).
            nameAr: nameInArabic(user),
            teamLeaderId: user.teamLeaderId,
        })
        const capped: Record<string, boolean> = {}
        const open = (name: string, rows: Row[], subject?: Subject) => {
            const left = subject ? rows.filter(d => !decided.has(`${d.userId}:${toDateString(d.date)}:${subject}`)) : rows
            capped[name] = left.length > limit
            return left.slice(0, limit).map(shape)
        }
        const late = open("late", lateRows, "LATENESS")
        const early = open("early", earlyRows, "EARLY_LEAVE")
        const absent = open("absent", absentRows, "ABSENCE")
        const incomplete = open("incomplete", incompleteRows)
        const departure = open("departure", departureRows)
        const overtime = open("overtime", overtimeRows)
        const [offers, recorded] = await Promise.all([
            leaveOffers(companyId, waitingFor.leave ? absent.filter(waitingFor.leave) : []),
            leavesRecorded(decisions.slice(0, limit).filter(d => d.subject === "ABSENCE" && d.outcome === "EXCUSED").map(d => d.id)),
        ])
        return {
            late, early, incomplete, departure, overtime,
            absent: absent.map(d => ({ ...d, leave: offers.get(d.id) ?? null })),
            decided: decisions.slice(0, limit).map(({ user, date, ...d }) => ({ ...d, date: toDateString(date), name: `${user.firstName} ${user.lastName}`.trim(), nameAr: nameInArabic(user), teamLeaderId: user.teamLeaderId, leave: recorded.get(d.id) ?? null })),
            counts: {
                late: late.length, early: early.length, absent: absent.length, incomplete: incomplete.length, departure: departure.length, overtime: overtime.length,
                permissions, missing, unmatched,
            },
            /** Kinds with more than the list shows: "500+" rather than a count that reads as the whole. */
            capped,
        }
    }

    /** Excuses or accepts one part of somebody's day. Deciding again replaces the decision. */
    static async decide(companyId: string, input: DecisionInput, actorId: string) {
        if (!isDateString(input.date)) fail("INVALID_DATE")
        if (input.userId === actorId) fail("CANNOT_CORRECT_OWN")
        const reason = input.reason?.trim() || null
        // A day with one scan, marked absent or accepted as it is, always says why (decision 22).
        if ((input.outcome === "EXCUSED" || input.subject === "INCOMPLETE") && !reason) fail("REASON_REQUIRED")
        const date = wallClock(`${input.date}T00:00:00`)
        const saved = await prisma.$transaction(async tx => {
            const person = await tx.user.findFirst({ where: { id: input.userId, companyId, status: { not: "DELETED" } }, select: { id: true } })
            if (!person) fail("USER_NOT_FOUND")
            await openMonth(tx, companyId, input.date, input.userId)
            // Only an exception that is there now can be decided — or a decision
            // already made, changed. Otherwise a future day could be excused in
            // advance and the waiver applied, unseen, when it came (review on #15).
            const already = await tx.attendanceDayDecision.findUnique({ where: { userId_date_subject: { userId: input.userId, date, subject: input.subject } }, select: { id: true } })
            const day = await tx.attendanceDay.findUnique({
                where: { companyId_userId_date: { companyId, userId: input.userId, date } },
                select: { status: true, lateMinutes: true, earlyLeaveMinutes: true, expectedStartMinutes: true },
            })
            if (!already) {
                // Early leave is decided on a day present, or one that waits on its departure (PR 274);
                // a day with one scan while it waits on the other (PR 275).
                const fits = !!day && (
                    input.subject === "LATENESS" ? day.status === "PRESENT" && day.lateMinutes > 0
                        : input.subject === "EARLY_LEAVE" ? (day.status === "PRESENT" && day.earlyLeaveMinutes > 0) || day.status === "TO_CONFIRM"
                            : input.subject === "INCOMPLETE" ? day.status === "INCOMPLETE"
                                : day.status === "ABSENT")
                if (!fits) fail("NOTHING_TO_DECIDE")
            }
            // Turned into leave, it's undone first, with what the leave took.
            if (already && input.subject === "ABSENCE" && await tx.dayOffRequest.findUnique({ where: { id: already.id }, select: { id: true } })) fail("NOTHING_TO_DECIDE")
            // Nobody is absent on a day off: a rest day or holiday is only accepted as it is.
            if (input.subject === "INCOMPLETE" && input.outcome === "ACCEPTED" && day?.expectedStartMinutes == null) fail("NOTHING_TO_DECIDE")
            const row = await tx.attendanceDayDecision.upsert({
                where: { userId_date_subject: { userId: input.userId, date, subject: input.subject } },
                create: { companyId, userId: input.userId, date, subject: input.subject, outcome: input.outcome, reason, decidedById: actorId },
                update: { outcome: input.outcome, reason, decidedById: actorId, decidedAt: new Date() },
            })
            await AuditLogService.log("DECIDE_ATTENDANCE_DAY", "ATTENDANCE_DAY_DECISION", row.id, {
                tx, ...(await actorOf(tx, actorId)),
                details: { companyId, userId: input.userId, date: input.date, subject: input.subject, outcome: input.outcome, reason },
            })
            return row
        }, LOCK_WAIT)
        await recomputeAfter(companyId, input.date, [input.userId])
        return { ...saved, date: input.date }
    }

    /** What acceptAll would take of these dates, for whoever corrects these people. */
    static async deductible(companyId: string, query: Dates, corrects: Visibility, actorId: string): Promise<Deductible> {
        const { take, asked, own } = await toDeduct(prisma, companyId, query, corrects, actorId)
        return { ...countOf(take), asked, own }
    }

    /**
     * Accepts at once every lateness, early leave and absence of these dates
     * that nobody reviewed (LATER_CHANGES_PLAN.md §7.85): each is charged by the
     * policy, as it already is, and leaves the list. Each is a decision of its
     * own, audited and undone as any other; what somebody decided stays.
     */
    static async acceptAll(companyId: string, query: Dates, corrects: Visibility, actorId: string): Promise<Omit<Deductible, "asked" | "own">> {
        if (!isDateString(query.from) || !isDateString(query.to) || query.to < query.from) fail("INVALID_DATE")
        const taken = await prisma.$transaction(async tx => {
            const dates: string[] = []
            for (let d = query.from; d <= query.to; d = addDays(d, 1)) dates.push(d)
            // Held first, so what's read below is what's decided: no single decision, nor an approval, comes between.
            const closed = await lockedMonths(tx, companyId, await lockDateMonths(tx, companyId, dates))
            const { take } = await toDeduct(tx, companyId, query, corrects, actorId)
            const { PayrollPeriodService } = await import("./payroll-period.service")
            const monthOf = await PayrollPeriodService.payrollMonthsOf(tx, companyId, [...new Set(take.map(d => d.date))])
            const open = take.filter(d => !closed.has(monthOf.get(d.date)!))
            if (open.length === 0) return open
            const rows = open.map(d => ({ id: randomUUID(), companyId, userId: d.userId, date: wallClock(`${d.date}T00:00:00`), subject: d.subject, outcome: "ACCEPTED" as const, decidedById: actorId }))
            await tx.attendanceDayDecision.createMany({ data: rows })
            const actor = await actorOf(tx, actorId)
            for (const row of rows) {
                await AuditLogService.log("DECIDE_ATTENDANCE_DAY", "ATTENDANCE_DAY_DECISION", row.id, {
                    tx, ...actor, companyId,
                    details: { companyId, userId: row.userId, date: toDateString(row.date), subject: row.subject, outcome: row.outcome, reason: null },
                })
            }
            return open
        }, LOCK_WAIT)
        if (taken.length > 0) await recomputeAfter(companyId, taken[0].date, [...new Set(taken.map(d => d.userId))])
        return countOf(taken)
    }

    /** A decision, whose it is, and whether it turned the day into leave. */
    static async decisionOf(id: string) {
        const decision = await prisma.attendanceDayDecision.findUnique({ where: { id }, include: { user: { select: { teamLeaderId: true } } } })
        return decision && { ...decision, leave: decision.subject === "ABSENCE" && (await leavesRecorded([id])).has(id) }
    }

    /**
     * Takes a decision back: the day is charged as measured, and listed again.
     * One that turned the day into leave takes the leave back with it, and
     * puts back the days it took; its person is told, as they were of the leave.
     */
    static async withdraw(id: string, actorId: string) {
        const out = await prisma.$transaction(async tx => {
            const d = await tx.attendanceDayDecision.findUnique({ where: { id } }) ?? fail("DECISION_NOT_FOUND")
            if (d.userId === actorId) fail("CANNOT_CORRECT_OWN")
            const date = toDateString(d.date)
            await openMonth(tx, d.companyId, date, d.userId)
            const leave = d.subject === "ABSENCE" ? await undoAbsenceLeave(tx, d) : null
            await tx.attendanceDayDecision.delete({ where: { id } })
            await AuditLogService.log("WITHDRAW_ATTENDANCE_DAY_DECISION", "ATTENDANCE_DAY_DECISION", id, {
                tx, ...(await actorOf(tx, actorId)),
                links: leave?.links,
                details: {
                    companyId: d.companyId, userId: d.userId, date, subject: d.subject,
                    ...(leave && { outcome: "LEAVE", type: leave.type, daysToDeduct: leave.daysToDeduct, deductionType: leave.deductionType }),
                },
            })
            if (leave) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notify(d.userId, "ATTENDANCE_DAY", { key: "notice_dayoff_mark_undone", params: { date: { date: d.date.toISOString() } } }, ATTENDANCE_PAGE, tx)
            }
            return { companyId: d.companyId, userId: d.userId, date }
        }, LOCK_WAIT)
        await recomputeAfter(out.companyId, out.date, [out.userId])
    }
}
