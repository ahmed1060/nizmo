import { prisma } from "@/lib/prisma"
import type { Prisma, UserStatus } from "@prisma/client"
import {
    timelineForMonth,
    eventForStatusChange,
    impliedStatusAt,
    reconcileStatus,
    previewSettlement,
    type EmploymentEventRow,
    type EmploymentEventType,
    type MonthTimeline,
    type SettlementPreview,
} from "@/lib/employment"
import { SalaryHistoryService } from "./salary-history.service"
import { TeamHandOff } from "./team-handoff.service"
import { notifyTeamMoves } from "./team-notify.service"
import { calendarParts } from "@/lib/time"
import { RoleAssignmentService } from "./role-assignment.service"
import { CashAdvanceService } from "./cash-advance.service"
import { companyHasModule } from "./company-package"
import { LOCK_WAIT, lockMonths } from "./attendance-lock"
import { resolveTimeZone } from "@/lib/timezone"
import { changesOf } from "@/lib/audit-changes"
import { monthKeyOf } from "@/lib/payroll-period"
import { approvedUndecided, openSuspensionMonths, suspendedMonth, suspensionQuestion, type SuspensionAnswer, type SuspensionQuestion } from "@/lib/suspension-pay"

/**
 * The one writer for what happened to somebody's employment.
 *
 * Same shape as SalaryHistoryService, and for the same reason. User.status is
 * what every screen and every gate reads; EmploymentEvent is what happened.
 * They move together or not at all — a person whose contract ended in the
 * timeline but who can still sign in is worse than either fact alone, because
 * each half is individually true and nobody can tell which one is stale.
 *
 * And, as with salary, the status only moves when the event is already in
 * force. A contract ending on the 1st of next month, recorded today, must not
 * lock somebody out for the rest of this one.
 */

/** What User.status reads once an event takes effect. */
const STATUS_AFTER: Record<EmploymentEventType, UserStatus> = {
    HIRED: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    UNSUSPENDED: "ACTIVE",
    CONTRACT_ENDED: "ARCHIVED",
    REINSTATED: "ACTIVE",
}

/** Whoever recorded something, with their name: a company's person or the Super Admin. */
async function recorderOf(tx: Prisma.TransactionClient, id: string) {
    const who = await tx.user.findUnique({ where: { id }, select: { firstName: true, lastName: true } })
        ?? await tx.superAdmin.findUnique({ where: { id }, select: { firstName: true, lastName: true } })
    return { id, name: who ? `${who.firstName} ${who.lastName}`.trim() : null }
}

/** Lifting a suspension without saying whether its days are deducted, or for another number of them: it carries what to ask. */
export class SuspensionPayUnanswered extends Error {
    constructor(readonly suspension: SuspensionQuestion) {
        super("SUSPENSION_PAY_UNANSWERED")
    }
}

/** Lifting a suspension that's over already: somebody else lifted it, or ended the contract, since the page was opened. */
export class SuspensionOver extends Error {
    constructor() {
        super("SUSPENSION_OVER")
    }
}

/** A month's suspended days decided for another number of them than there is now: it carries how many. */
export class SuspendedDaysChanged extends Error {
    constructor(readonly days: number) {
        super("SUSPENDED_DAYS_CHANGED")
    }
}

export class EmploymentService {
    /**
     * Record an employment event.
     *
     * `effectiveFrom` is the instant it takes effect, which for CONTRACT_ENDED
     * is the *first* instant they are no longer employed — the day before is
     * their last working day. Any date is allowed, past or future: a suspension
     * entered three days late has to be dated when it started, or the days in
     * between are paid as though nothing happened.
     */
    static async record(
        input: {
            userId: string
            type: EmploymentEventType
            effectiveFrom: Date
            reason?: string
            /** UNSUSPENDED only. */
            deductSuspension?: boolean | null
            createdById?: string | null
        },
        tx?: Prisma.TransactionClient,
    ) {
        if (input.deductSuspension != null && input.type !== "UNSUSPENDED") {
            // The decision belongs to the event that ends a suspension. Letting
            // it ride on any other type would put two answers in the timeline
            // with no rule for which one counts.
            throw new Error(`deductSuspension is only meaningful on UNSUSPENDED, not ${input.type}`)
        }

        const run = async (client: Prisma.TransactionClient) => {
            // Never the company's last Admin at work (ROLES_PLAN.md §4.2, rule
            // 8) — refused when recorded, dated today or not, so a scheduled
            // end of contract cannot leave the company without one later.
            await RoleAssignmentService.keepsAnAdmin(client, input.userId, { status: STATUS_AFTER[input.type] })
            const event = await client.employmentEvent.create({
                data: {
                    userId: input.userId,
                    type: input.type,
                    effectiveFrom: input.effectiveFrom,
                    reason: input.reason ?? null,
                    deductSuspension: input.deductSuspension ?? null,
                    createdById: input.createdById ?? null,
                },
            })

            if (input.effectiveFrom.getTime() <= Date.now()) {
                await client.user.update({
                    where: { id: input.userId },
                    data: { status: STATUS_AFTER[input.type] },
                })
            }

            return event
        }

        if (tx) return run(tx)
        const out = await prisma.$transaction(run)
        // Attendance prices days at the salary, and only while employed, in force on them.
        const { recomputeForPersonFrom } = await import("./attendance-recompute")
        await recomputeForPersonFrom(input.userId, input.effectiveFrom)
        return out
    }

    /** Takes back on somebody whose contract was ended, from now. */
    static async reinstate(input: { userId: string; reason?: string }, by: { id: string; role?: string | null }) {
        const effectiveFrom = new Date()
        const event = await prisma.$transaction(async tx => {
            const before = await tx.user.findUnique({ where: { id: input.userId }, select: { status: true, companyId: true } })
            const recorded = await this.record({ userId: input.userId, type: "REINSTATED", effectiveFrom, reason: input.reason, createdById: by.id }, tx)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("REINSTATE_USER", "USER", input.userId, {
                tx, companyId: before?.companyId, ...(by.role === "SUPER_ADMIN" ? { superAdminId: by.id } : { userId: by.id }),
                ...changesOf({ status: before?.status }, { status: STATUS_AFTER.REINSTATED }),
                details: { reason: input.reason },
                links: [{ type: "EMPLOYMENT_EVENT", id: recorded.id }],
            })
            return recorded
        }, LOCK_WAIT)
        const { recomputeForPersonFrom } = await import("./attendance-recompute")
        await recomputeForPersonFrom(input.userId, effectiveFrom)
        return event
    }

    /**
     * Record whatever employment event a status change amounts to.
     *
     * The bridge for the screens that already existed. A suspend toggle writes
     * User.status; without this it would leave no trace in the timeline, and a
     * payslip would pay a suspended month in full because nothing said
     * otherwise. Returns null when the transition is not about employment —
     * ACTIVE to OFFLINE is presence, not a change of contract.
     *
     * The status itself has already been written by the caller, so this only
     * adds the event: passing it back through record() would write the status a
     * second time, and on a future-dated event would write the wrong one.
     */
    static async recordStatusChange(
        input: {
            userId: string
            previousStatus: string | null | undefined
            newStatus: string
            reason?: string
            createdById?: string | null
        },
        tx?: Prisma.TransactionClient,
    ) {
        const type = eventForStatusChange(input.previousStatus, input.newStatus)
        if (!type) return null

        const client = tx ?? prisma
        return client.employmentEvent.create({
            data: {
                userId: input.userId,
                type,
                effectiveFrom: new Date(),
                reason: input.reason ?? null,
                // Undecided on purpose. Lifting a suspension is asked about, and
                // kept by liftSuspension; nothing recorded here is one.
                deductSuspension: null,
                createdById: input.createdById ?? null,
            },
        })
    }

    /**
     * What lifting somebody's suspension now has to ask, and what the answer
     * is kept from (LATER_CHANGES_PLAN.md §7.69). Nothing where the company's
     * package has no Payroll, which has no pay to take the days out of.
     */
    private static async readSuspension(db: Prisma.TransactionClient | typeof prisma, userId: string, locked: boolean) {
        const user = await db.user.findUnique({ where: { id: userId }, select: { companyId: true, company: { select: { timezone: true } } } })
        const companyId = user?.companyId
        if (!companyId || !(await companyHasModule(companyId, "PAYROLL", db))) return null
        const settings = await db.systemSettings.findUnique({ where: { id: "default" }, select: { defaultTimezone: true } })
        const timeZone = resolveTimeZone(user.company?.timezone, settings?.defaultTimezone)
        let now = new Date()
        let events = await this.history(userId, db)
        if (locked) {
            // Approving a month's payroll takes the same locks, so none of these is approved before the answer is kept.
            await lockMonths(db as Prisma.TransactionClient, companyId, openSuspensionMonths(events, now, timeZone))
            // Somebody else may have lifted it while this waited for them, so what's asked is read from what they left, as of now.
            now = new Date()
            events = await this.history(userId, db)
        }
        const approved = await db.payrollRun.findFirst({
            where: { companyId, status: { in: ["APPROVED", "PAID"] } },
            orderBy: [{ year: "desc" }, { month: "desc" }],
            select: { year: true, month: true },
        })
        const approvedThrough = approved ? monthKeyOf(approved.year, approved.month) : null
        return {
            now,
            question: suspensionQuestion(events, now, approvedThrough, timeZone),
            keptPaid: approvedUndecided(events, now, approvedThrough, timeZone),
        }
    }

    /** Refuses lifting a suspension until its question is answered, before anything else of the save is written. */
    static async needsSuspensionAnswer(userId: string, answer: SuspensionAnswer | null) {
        const question = (await this.readSuspension(prisma, userId, false))?.question
        if (question && answer?.days !== question.days) throw new SuspensionPayUnanswered(question)
    }

    /**
     * Records that a suspension is over, with whether its days come out of
     * pay (LATER_CHANGES_PLAN.md §7.69). In the transaction that writes the
     * status, so neither is kept without the other.
     *
     * Read again under the months' locks: a month approved, or a day passed,
     * since it was asked changes the number of days, and it's asked again.
     * Deducted, the days nobody decided in months already approved are kept as
     * paid, as their payslips paid them, by a decision of their own (§7.71).
     * Hands back the answer where it was asked.
     *
     * Two people lifting it at once wait on the same locks, and only the
     * first one's answer is what payroll follows, so the second is refused
     * (SUSPENSION_OVER) rather than told it was kept.
     */
    static async liftSuspension(
        input: { userId: string; answer: SuspensionAnswer | null; createdById?: string | null },
        tx: Prisma.TransactionClient,
    ): Promise<SuspensionAnswer | null> {
        const asked = await this.readSuspension(tx, input.userId, true)
        const now = asked?.now ?? new Date()
        // Read once the locks are held: before them it could be a moment old.
        const user = await tx.user.findUnique({ where: { id: input.userId }, select: { status: true } })
        if (user?.status !== "SUSPENDED") throw new SuspensionOver()
        const question = asked?.question ?? null
        if (question && input.answer?.days !== question.days) throw new SuspensionPayUnanswered(question)
        const deduct = question && input.answer ? input.answer.deduct : null
        if (deduct) for (const at of asked?.keptPaid ?? []) await this.markMonth(tx, input.userId, at, false, input.createdById ?? null)
        await tx.employmentEvent.create({
            data: { userId: input.userId, type: "UNSUSPENDED", effectiveFrom: now, deductSuspension: deduct, createdById: input.createdById ?? null },
        })
        return question ? input.answer : null
    }

    /** One month's decision about a suspension, written where it goes, or changed there. */
    private static async markMonth(tx: Prisma.TransactionClient, userId: string, at: Date, deduct: boolean, createdById: string | null) {
        const its = { userId, type: "SUSPENDED" as const, effectiveFrom: at }
        const data = { deductSuspension: deduct, createdById }
        // One with an answer already: the suspension's own row, at the same instant, has none (monthDecision).
        const { count } = await tx.employmentEvent.updateMany({ where: { ...its, deductSuspension: { not: null } }, data })
        if (count === 0) await tx.employmentEvent.create({ data: { ...its, ...data } })
    }

    /**
     * Decides, from the Payroll page, whether a month's suspended days come out
     * of pay (LATER_CHANGES_PLAN.md §7.71), the person staying as they are:
     * suspended still, or not. For that month alone. The next one is decided
     * on its own, before it's approved.
     *
     * Under the month's lock, which approving it and lifting a suspension take
     * too: an approved month never changes, and the days counted here are the
     * ones shown, or it's asked again (SUSPENDED_DAYS_CHANGED).
     */
    static async decideMonth(
        input: { companyId: string; userId: string; year: number; month: number; answer: SuspensionAnswer },
        session: { user: { id: string; role?: string | null } },
    ): Promise<{ days: number; deduct: boolean }> {
        const { companyId, userId, year, month, answer } = input
        return prisma.$transaction(async tx => {
            const person = await tx.user.findFirst({ where: { id: userId, companyId, status: { not: "DELETED" } }, select: { company: { select: { timezone: true } } } })
            if (!person) throw new Error("USER_NOT_FOUND")
            const settings = await tx.systemSettings.findUnique({ where: { id: "default" }, select: { defaultTimezone: true } })
            const timeZone = resolveTimeZone(person.company?.timezone, settings?.defaultTimezone)
            await lockMonths(tx, companyId, [monthKeyOf(year, month)])
            const run = await tx.payrollRun.findUnique({ where: { companyId_month_year: { companyId, month, year } }, select: { status: true } })
            if (run && run.status !== "DRAFT") throw new Error("PAYROLL_MONTH_LOCKED")
            // Decided ahead, it would be for days nobody has been suspended on yet.
            const { year: thisYear, month: thisMonth } = calendarParts(new Date(), timeZone)
            if (monthKeyOf(year, month) > monthKeyOf(thisYear, thisMonth)) throw new Error("MONTH_NOT_BEGUN")
            const { PayrollRunService } = await import("./payroll-run.service")
            const settledTo = (await PayrollRunService.settledDays(tx, companyId, year, month, timeZone)).get(userId)
            const its = suspendedMonth(await this.history(userId, tx), year, month, timeZone, settledTo)
            if (!its || its.days !== answer.days) throw new SuspendedDaysChanged(its?.days ?? 0)
            for (const at of its.marks) await this.markMonth(tx, userId, at, answer.deduct, session.user.id)
            const now = suspendedMonth(await this.history(userId, tx), year, month, timeZone, settledTo)
            const { AuditLogService } = await import("./audit-log.service")
            const bySuperAdmin = session.user.role === "SUPER_ADMIN"
            await AuditLogService.log("DECIDE_SUSPENDED_DAYS", "USER", userId, {
                tx, userId: bySuperAdmin ? null : session.user.id, superAdminId: bySuperAdmin ? session.user.id : null,
                // How the month's suspended days stood, as one decided before may be changed.
                ...changesOf(
                    { daysDeducted: its.deducted, daysPaid: its.paid, daysUndecided: its.undecided },
                    { daysDeducted: now?.deducted, daysPaid: now?.paid, daysUndecided: now?.undecided },
                ),
                details: { companyId, month, year, deductSuspension: answer.deduct, suspendedDays: its.days },
            })
            return { days: its.days, deduct: answer.deduct }
        }, LOCK_WAIT)
    }

    /** Everything on record for a person, oldest first. */
    static async history(userId: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<EmploymentEventRow[]> {
        const events = await db.employmentEvent.findMany({
            where: { userId },
            orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
        })
        return events.map(e => ({
            type: e.type as EmploymentEventType,
            effectiveFrom: e.effectiveFrom,
            reason: e.reason,
            deductSuspension: e.deductSuspension,
            createdAt: e.createdAt,
        }))
    }

    /** Which days of a month somebody was employed, and which were suspended. */
    static async timelineForMonth(
        userId: string,
        year: number,
        month: number,
        timeZone?: string,
    ): Promise<MonthTimeline> {
        return timelineForMonth(await this.history(userId), year, month, timeZone)
    }

    /**
     * Bring User.status in line with the timeline for every event whose date
     * has arrived.
     *
     * This is what makes a future-dated event mean anything. record() only
     * moves the status when the event is already in force, which is right — a
     * contract ending on the 1st of next month must not lock somebody out
     * today — but it leaves the change waiting for something to apply it, and
     * without this job that something never comes. The person would keep
     * working, keep logging in, and keep being paid, with a timeline that has
     * said since last month that they left.
     *
     * Only the accounts the timeline has an opinion about are read: a
     * suspension, an unsuspension, a contract end or a reinstatement somewhere
     * in their history. The backfilled population — one HIRED row at the epoch
     * and nothing since — is skipped, because there is nothing there that could
     * disagree with anything.
     */
    static async applyDueEvents(now: Date = new Date()) {
        const candidates = await prisma.user.findMany({
            where: {
                EmploymentEvent: {
                    some: { type: { in: ["SUSPENDED", "UNSUSPENDED", "CONTRACT_ENDED", "REINSTATED"] } },
                },
            },
            select: {
                id: true,
                status: true,
                role: true,
                companyId: true,
                EmploymentEvent: {
                    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
                    select: { type: true, effectiveFrom: true, createdAt: true, deductSuspension: true, reason: true, createdById: true },
                },
            },
        })

        const applied: { userId: string; from: string; to: string }[] = []

        for (const user of candidates) {
            const events: EmploymentEventRow[] = user.EmploymentEvent.map(e => ({
                type: e.type as EmploymentEventType,
                effectiveFrom: e.effectiveFrom,
                reason: e.reason,
                deductSuspension: e.deductSuspension,
                createdAt: e.createdAt,
            }))

            const next = reconcileStatus(user.status, impliedStatusAt(events, now))
            if (!next) continue

            // Checked when the event was recorded; checked again now, since
            // another Admin may have left in between. Held rather than failed:
            // the job goes on for everyone else, and the event applies on the
            // first run after the company has another Admin.
            try {
                await RoleAssignmentService.keepsAnAdmin(prisma, user.id, { status: next })
            } catch (e: any) {
                if (e?.message !== "LAST_ADMIN") throw e
                console.warn(`[EMPLOYMENT] Holding ${next} for ${user.id}: the company's last Admin at work`)
                continue
            }

            // A leader archived today may have been given somebody after the
            // contract end was recorded (their team was moved then, but they
            // kept working). Released together with the archive, or not at all.
            // So is a cash advance given them, or put back on theirs, since:
            // it becomes a debt as their settlement's did (CLIENTS_PLAN.md
            // §7.3), recorded as by whoever recorded the ending, where the
            // company's package has Payroll (CashAdvanceService.toDebt).
            const released = await prisma.$transaction(async (tx) => {
                let rehome: Awaited<ReturnType<typeof TeamHandOff.unassignRemaining>> | null = null
                if (next === "ARCHIVED") {
                    rehome = user.role === "TEAM_LEADER" ? await TeamHandOff.unassignRemaining(tx, user.id) : null
                    if (user.companyId) {
                        const ended = [...user.EmploymentEvent].reverse().find(e => e.type === "CONTRACT_ENDED")
                        await CashAdvanceService.toDebt(tx, user.companyId, user.id, null, { dueDate: now, by: await recorderOf(tx, ended?.createdById ?? user.id) })
                    }
                }
                await tx.user.update({ where: { id: user.id }, data: { status: next } })
                // By nobody: whoever recorded the event has an entry of their own.
                const { AuditLogService } = await import("./audit-log.service")
                await AuditLogService.log("SYSTEM_EMPLOYMENT_STATUS", "USER", user.id, {
                    tx, companyId: user.companyId, ...changesOf({ status: user.status }, { status: next }),
                })
                return rehome
            })
            if (released) await notifyTeamMoves(TeamHandOff.moves(user.id, released))
            applied.push({ userId: user.id, from: user.status, to: next })
        }

        return { checked: candidates.length, applied }
    }

    /**
     * What ending a contract on a given date would settle at, without ending it.
     *
     * The preview is the point: the sign flips on whether the month's salary
     * had already gone out, so an admin picking a date needs to see which way
     * it falls before they commit, not after.
     *
     * `paidMinor` comes from the caller because what has been paid lives in the
     * payroll tables, which arrive with the payroll schema. Until then it is
     * zero, which reads as "payday has not come round" — the preview is honest
     * about being computed from what it was given.
     */
    static async previewSettlement(input: {
        userId: string
        endsAt: Date
        paidMinor?: number
        timeZone?: string
    }): Promise<SettlementPreview> {
        // The last working day's month, as previewSettlement settles (LATER_CHANGES_PLAN.md §7.42).
        const { year, month } = calendarParts(new Date(input.endsAt.getTime() - 1), input.timeZone)
        const [events, rates] = await Promise.all([
            this.history(input.userId),
            SalaryHistoryService.ratesForMonth(input.userId, year, month, input.timeZone),
        ])

        return previewSettlement({
            events,
            rates,
            endsAt: input.endsAt,
            paidMinor: input.paidMinor,
            timeZone: input.timeZone,
        })
    }
}
