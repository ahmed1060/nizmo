import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { calendarMonth } from "@/lib/time"
import { resolveTimeZone } from "@/lib/timezone"
import { toMinor } from "@/lib/payroll"
import { figureFor, byPeriod, periodKey } from "@/lib/salary-figure"
import { daysError, fixedError, MAX_DAYS, type AdjustmentUnit } from "@/lib/adjustment-form"
import { LOCK_WAIT, lockMonths } from "./attendance-lock"
import { monthKeyOf } from "@/lib/payroll-period"
import { canUndoAdjustment } from "@/lib/approval"
import { withoutRequestId } from "@/lib/payslip-line-label"

// Decimal.toJSON() returns a *string*, so a SalaryRecord/SalaryAdjustment
// passed straight into ApiResponse.success(...) would silently change these
// fields from numbers to strings on the wire — breaking any frontend code
// doing arithmetic or .toFixed() on them. Every method that returns one of
// these to a route converts through these first.
function serializeSalaryRecord<T extends { deductions: Prisma.Decimal; bonusDays: Prisma.Decimal; fixedBonus: Prisma.Decimal; fixedDeduction: Prisma.Decimal; baseSalary: Prisma.Decimal }>(record: T) {
    return { ...record, deductions: Number(record.deductions), bonusDays: Number(record.bonusDays), fixedBonus: Number(record.fixedBonus), fixedDeduction: Number(record.fixedDeduction), baseSalary: Number(record.baseSalary) }
}

function serializeSalaryAdjustment<T extends { amount: Prisma.Decimal }>(adjustment: T) {
    return { ...adjustment, amount: Number(adjustment.amount) }
}

/** Where an adjustment came from. Stored, so nothing has to guess later. */
export type AdjustmentSource = "MANUAL" | "TASK_PENALTY" | "DAY_OFF" | "SETTLEMENT"

/**
 * The two statuses that end an adjustment's life, and they are not the same
 * thing.
 *
 * ROLLED_BACK is "this should never have existed" — a mis-keyed amount, the
 * wrong person. REVERSED is "this was correct when it was made, and is now
 * being undone" — a penalty appealed, a deduction waived. Both remove the days
 * from the month they landed on; they differ in what they say to whoever reads
 * the history a year later, which is the only reason anybody reads it.
 *
 * Both are terminal, and both have to be guarded. Guarding one and not the
 * other is how an adjustment gets undone twice, and the second undo credits
 * days that were never taken.
 */
export const TERMINAL_ADJUSTMENT_STATUSES = ["ROLLED_BACK", "REVERSED"] as const
export type TerminalAdjustmentStatus = typeof TERMINAL_ADJUSTMENT_STATUSES[number]

export function isTerminalAdjustment(status: string): boolean {
    return (TERMINAL_ADJUSTMENT_STATUSES as readonly string[]).includes(status)
}

/** Keep writes and undo on the same period lock as payroll approval. */
async function openAdjustmentMonth(tx: Prisma.TransactionClient, userId: string, month: number, year: number) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { companyId: true } })
    if (!user?.companyId) return
    await lockMonths(tx, user.companyId, [monthKeyOf(year, month)])
    const run = await tx.payrollRun.findUnique({
        where: { companyId_month_year: { companyId: user.companyId, month, year } },
        select: { status: true },
    })
    if (!canUndoAdjustment(run?.status ?? null)) throw new Error("MONTH_CLOSED")
}

function adjustmentColumn(type: string, unit: string): "bonusDays" | "deductions" | "fixedBonus" | "fixedDeduction" {
    if (unit === "EGP") return type === "BONUS" ? "fixedBonus" : "fixedDeduction"
    return type === "BONUS" ? "bonusDays" : "deductions"
}

export class SalaryService {
    /**
     * Ensure a salary record exists for a month. Upsert, so concurrent callers
     * cannot create two.
     */
    static async ensureRecordExists(userId: string, month: number, year: number, baseSalary: number | Prisma.Decimal, tx?: any) {
        const prismaClient = tx || prisma
        const daysInMonth = new Date(year, month, 0).getDate()

        return await prismaClient.salaryRecord.upsert({
            where: { userId_month_year: { userId, month, year } },
            update: {}, // Do nothing if it exists
            create: {
                userId,
                month,
                year,
                totalDays: daysInMonth,
                baseSalary: baseSalary,
                deductions: 0,
                bonusDays: 0
            }
        })
    }

    /**
     * What a month's salary was, for a record being created now.
     *
     * The salary history knows; User.salary only knows today. For the current
     * month those agree, and for any earlier one they do not — which matters
     * now that an adjustment can be filed against a past month at all. Falls
     * back to User.salary when there is no history covering that month, because
     * a missing rate must not stop a deduction being recorded.
     */
    private static async baseSalaryFor(userId: string, month: number, year: number): Promise<number> {
        try {
            const { SalaryHistoryService } = await import("./salary-history.service")
            const rates = await SalaryHistoryService.ratesForMonth(userId, year, month)
            // The rate the month opens on. A mid-month change splits the month for
            // payroll, but a SalaryRecord carries one figure.
            return rates[0].monthlyMinor / 100
        } catch {
            const user = await prisma.user.findUnique({ where: { id: userId }, select: { salary: true } })
            return Number(user?.salary || 0)
        }
    }

    /**
     * The one door through which a bonus or deduction reaches a salary record.
     *
     * Four paths used to write adjustments — a manual bonus, a manual
     * deduction, a task penalty and a day-off deduction — and each computed its
     * own month, incremented its own record and wrote its own row. Two of them
     * also hand-rolled the find-or-create, with their own idea of how many days
     * a month has and where a base salary comes from. Nothing recorded which
     * record an adjustment had actually touched, so undoing one re-derived the
     * month from the write time and hoped it matched.
     *
     * Now the period is an argument, defaulting to the current month, and it is
     * stored on the row. An adjustment for a month that has already passed is
     * ordinary rather than inexpressible, and an undo reads where the days went
     * instead of guessing.
     */
    static async applyAdjustment(
        input: {
            userId: string
            type: "BONUS" | "DEDUCTION"
            amount: number
            source: AdjustmentSource
            unit?: AdjustmentUnit
            sourceId?: string | null
            reason?: string | null
            /** Defaults to the current calendar month. */
            month?: number
            year?: number
            /** Skips the salary lookup when the caller already has it. */
            baseSalary?: number | Prisma.Decimal
        },
        tx?: Prisma.TransactionClient,
    ) {
        const unit = input.unit ?? "DAYS"
        if (unit === "EGP"
            ? input.source !== "MANUAL" || fixedError(String(input.amount))
            : !Number.isFinite(input.amount) || input.amount <= 0 || input.amount > MAX_DAYS) {
            throw new Error("INVALID_ADJUSTMENT_AMOUNT")
        }

        const period = input.month != null && input.year != null
            ? { month: input.month, year: input.year }
            : calendarMonth(new Date())

        const baseSalary = input.baseSalary ?? await this.baseSalaryFor(input.userId, period.month, period.year)

        const run = async (client: Prisma.TransactionClient) => {
            // The month's payroll lock, whatever writes it: a final settlement reads the month's adjustments under
            // it, so one written meanwhile, a task penalty or a day off taken from salary included, waits for it
            // rather than slipping past (§7.48; Codex review on PR 530). Taken again where a caller holds it.
            const owner = await client.user.findUnique({ where: { id: input.userId }, select: { companyId: true } })
            if (owner?.companyId) await lockMonths(client, owner.companyId, [monthKeyOf(period.year, period.month)])
            const record = await this.ensureRecordExists(
                input.userId, period.month, period.year, baseSalary, client,
            )

            await client.salaryRecord.update({
                where: { id: record.id },
                data: { [adjustmentColumn(input.type, unit)]: { increment: input.amount } },
            })

            const adjustment = await client.salaryAdjustment.create({
                data: {
                    userId: input.userId,
                    type: input.type,
                    amount: input.amount,
                    unit,
                    reason: input.reason ?? null,
                    status: "ACTIVE",
                    month: period.month,
                    year: period.year,
                    source: input.source,
                    sourceId: input.sourceId ?? null,
                },
            })

            return { adjustment, record, month: period.month, year: period.year }
        }

        return tx ? run(tx) : prisma.$transaction(run, LOCK_WAIT)
    }

    /**
     * Moves a deduction in days, whole, to another month, both months'
     * totals with it (LATER_CHANGES_PLAN.md §7.68). The caller holds both
     * months' locks.
     */
    static async moveDeduction(
        input: { id: string; userId: string; days: number; from: { year: number; month: number }; to: { year: number; month: number } },
        tx: Prisma.TransactionClient,
    ) {
        const { userId, days } = input
        const [from, to] = [input.from, input.to].map(({ year, month }) => ({ year, month }))
        await this.ensureRecordExists(userId, to.month, to.year, await this.baseSalaryFor(userId, to.month, to.year), tx)
        await tx.salaryRecord.updateMany({ where: { userId, ...from }, data: { deductions: { increment: -days } } })
        await tx.salaryRecord.updateMany({ where: { userId, ...to }, data: { deductions: { increment: days } } })
        await tx.salaryAdjustment.update({ where: { id: input.id }, data: to })
    }

    /**
     * The calendar this person's months are measured in.
     *
     * Their company's, falling back to the platform default and then to the
     * built-in — the same two-level resolution every other caller uses, so the
     * fallback is never re-improvised here.
     */
    private static async zoneFor(userId: string): Promise<string> {
        const [user, settings] = await Promise.all([
            prisma.user.findUnique({
                where: { id: userId },
                select: { company: { select: { timezone: true } } },
            }),
            prisma.systemSettings.findUnique({
                where: { id: "default" },
                select: { defaultTimezone: true },
            }),
        ])
        return resolveTimeZone(user?.company?.timezone, settings?.defaultTimezone)
    }

    /**
     * Every month from the first record to this one, so a history has no holes.
     *
     * Split out of getHistory, which used to do this on a GET. A read that
     * creates rows is a read that behaves differently the second time it is
     * called, cannot be cached, and quietly writes to the database from a
     * dashboard render. The gap filling is real work and still happens — it is
     * just named now, and called deliberately.
     */
    static async ensureRecordsThrough(userId: string) {
        // In this person's own company calendar, for the same reason the cron
        // resolves it per company: "which month is it" has no single answer
        // across tenants, and filling a history up to the wrong month either
        // leaves a hole or invents a row a month early.
        const { month: currentMonth, year: currentYear } = calendarMonth(new Date(), await this.zoneFor(userId))

        const existingRecords = await prisma.salaryRecord.findMany({
            where: { userId },
            orderBy: [{ year: "asc" }, { month: "asc" }],
        })

        if (existingRecords.length === 0) {
            await this.ensureRecordExists(
                userId, currentMonth, currentYear,
                await this.baseSalaryFor(userId, currentMonth, currentYear),
            )
            return
        }

        // A month can have its record before it comes: leave taken out of salary that runs into it is
        // deducted there (LATER_CHANGES_PLAN.md §7.68). It isn't where the history has got to, so the walk
        // starts from the latest month not made ahead, or the months before it would be left out.
        const indexOf = (r: { year: number; month: number }) => r.year * 12 + r.month
        const reached = existingRecords.filter(r => indexOf(r) <= currentYear * 12 + currentMonth)
        if (reached.length === 0) {
            await this.ensureRecordExists(
                userId, currentMonth, currentYear,
                await this.baseSalaryFor(userId, currentMonth, currentYear),
            )
            return
        }
        const zone = await this.zoneFor(userId)
        const inTime = reached.filter(r => indexOf(calendarMonth(r.createdAt, zone)) >= indexOf(r))

        const existingSet = new Set(existingRecords.map(r => `${r.year}-${r.month}`))
        const latest = inTime[inTime.length - 1] ?? reached[reached.length - 1]
        let iterYear = latest.year
        let iterMonth = latest.month

        // Typed on purpose: these used to union with existingRecords into an
        // untyped any[], which hid a real Decimal-arithmetic bug below from the
        // compiler (see netDays).
        type PendingSalaryRecord = {
            month: number
            year: number
            totalDays: number
            deductions: number
            bonusDays: number
        }
        const created: PendingSalaryRecord[] = []

        while (true) {
            iterMonth++
            if (iterMonth > 12) { iterMonth = 1; iterYear++ }

            if (iterYear > currentYear || (iterYear === currentYear && iterMonth > currentMonth)) break
            if (existingSet.has(`${iterYear}-${iterMonth}`)) continue

            let prevM = iterMonth - 1
            let prevY = iterYear
            if (prevM === 0) { prevM = 12; prevY-- }

            const prevRecord = existingRecords.find(r => r.month === prevM && r.year === prevY)
                ?? created.find(r => r.month === prevM && r.year === prevY)

            // A month whose deductions exceed its days carries the shortfall
            // forward rather than paying a negative salary.
            let carryOverDeduction = 0
            if (prevRecord) {
                // Number(), not arithmetic on the Decimal: decimal.js defines
                // valueOf() to return a *string*, deliberately, so `-` on two
                // of these would concatenate instead of subtract.
                const netDays = prevRecord.totalDays - Number(prevRecord.deductions) + Number(prevRecord.bonusDays)
                if (netDays < 0) carryOverDeduction = Math.abs(netDays)
            }

            const totalDays = new Date(iterYear, iterMonth, 0).getDate()

            // The month's own rate, not today's. Backfilling a year of history
            // at the current salary would state, in a column payroll reads, that
            // somebody has always earned what they earn now.
            await this.ensureRecordExists(
                userId, iterMonth, iterYear,
                await this.baseSalaryFor(userId, iterMonth, iterYear),
            )

            if (carryOverDeduction > 0) {
                await prisma.salaryRecord.update({
                    where: { userId_month_year: { userId, month: iterMonth, year: iterYear } },
                    data: { deductions: { increment: carryOverDeduction } },
                })
            }

            created.push({ month: iterMonth, year: iterYear, totalDays, deductions: carryOverDeduction, bonusDays: 0 })
        }
    }

    /** A read. Call ensureRecordsThrough first if the gaps matter. */
    static async getHistory(userId: string) {
        const records = await prisma.salaryRecord.findMany({
            where: { userId },
            orderBy: [{ year: "desc" }, { month: "desc" }],
        })
        return records.map(serializeSalaryRecord)
    }

    /**
     * The history, with the payslip that settles each month attached.
     *
     * H1: the screen used to compute its own net from base ÷ days × payable
     * days — a second payroll calculation, in a template, blind to employment
     * timelines, mid-month rates, suspensions and debt recovery. This hands it
     * the real figure wherever payroll has produced one, so the estimate is
     * left doing the only job it can still do honestly: months from before
     * payroll existed.
     *
     * Drafts are excluded. A draft is recomputed every time the register is
     * opened, and a history that moved between two readings would be worse than
     * one that is frank about being an estimate.
     */
    static async historyWithPayslips(userId: string) {
        const [records, payslips] = await Promise.all([
            this.getHistory(userId),
            prisma.payslip.findMany({
                where: {
                    userId,
                    excluded: false,
                    payrollRun: { status: { in: ["APPROVED", "PAID"] } },
                },
                select: {
                    id: true,
                    netAmount: true,
                    payrollRun: { select: { year: true, month: true, status: true } },
                },
            }),
        ])

        const index = byPeriod(payslips.map(p => ({
            id: p.id,
            year: p.payrollRun.year,
            month: p.payrollRun.month,
            status: p.payrollRun.status as "APPROVED" | "PAID",
            netMinor: toMinor(p.netAmount.toString()),
        })))

        return records.map(record => ({
            ...record,
            figure: figureFor(record, index.get(periodKey(record))),
        }))
    }

    /** A manual bonus or deduction, entered by an admin. */
    static async addAdjustment(
        userId: string,
        type: "BONUS" | "DEDUCTION",
        amount: number,
        session: any,
        reason?: string,
        period?: { month: number; year: number },
        unit: AdjustmentUnit = "DAYS",
    ) {
        if ((unit === "EGP" ? fixedError : daysError)(String(amount))) {
            throw new Error("INVALID_ADJUSTMENT_AMOUNT")
        }

        const target = period ?? calendarMonth(new Date(), await this.zoneFor(userId))
        // Payroll approval can hold the month lock for up to two minutes.
        return await prisma.$transaction(async (tx) => {
            await openAdjustmentMonth(tx, userId, target.month, target.year)
            const { adjustment, record, month, year } = await this.applyAdjustment({
                userId, type, amount, unit, source: "MANUAL", reason: reason || null, ...target,
            }, tx)

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log(type === 'BONUS' ? 'ADD_BONUS' : 'ADD_DEDUCTION', 'SALARY', userId, {
                tx,
                userId: session.user.role !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: session.user.role === 'SUPER_ADMIN' ? session.user.id : null,
                details: {
                    amount,
                    unit,
                    reason,
                    month,
                    year,
                    recordId: record.id,
                    targetUserId: userId
                }
            })

            const { NotificationService } = await import("./notification.service")
            const key = unit === "EGP"
                ? (type === "BONUS" ? "notice_bonus_added_egp" : "notice_deduction_added_egp")
                : (type === "BONUS" ? "notice_bonus_added" : "notice_deduction_added")
            await NotificationService.notify(
                userId,
                type === 'BONUS' ? 'BONUS_ADDED' : 'DEDUCTION_ADDED',
                { key, params: { amount } },
                userId,
                tx
            )

            return serializeSalaryAdjustment(adjustment)
        }, { timeout: 150_000 })
    }

    /**
     * Take an adjustment back off the month it landed on.
     *
     * Shared by rollback and reversal, which differ only in what they mean and
     * in what they write to the audit trail. The period comes off the row, so
     * the amount is removed from the same unit and record it landed on. The old
     * code re-derived the month from createdAt, which is the same answer right
     * up until it is not.
     */
    private static async undoAdjustment(
        userId: string,
        adjId: string,
        session: any,
        outcome: TerminalAdjustmentStatus,
        auditAction: string,
        reason?: string,
    ) {
        const adjustment = await prisma.salaryAdjustment.findUnique({ where: { id: adjId } })

        if (!adjustment || adjustment.userId !== userId) throw new Error("INVALID_ADJUSTMENT")
        // Both terminal statuses, not just the one that existed first. An
        // adjustment undone twice credits back days that were only ever taken
        // once.
        if (isTerminalAdjustment(adjustment.status)) throw new Error("INVALID_ADJUSTMENT")

        return await prisma.$transaction(async (tx) => {
            await openAdjustmentMonth(tx, userId, adjustment.month, adjustment.year)
            const record = await tx.salaryRecord.findUnique({
                where: { userId_month_year: { userId, month: adjustment.month, year: adjustment.year } },
            })
            if (!record) throw new Error("RECORD_NOT_FOUND")

            // The conditional write also protects users without a company-month lock.
            const changed = await tx.salaryAdjustment.updateMany({
                where: { id: adjId, userId, status: "ACTIVE" },
                data: { status: outcome },
            })
            if (changed.count !== 1) throw new Error("INVALID_ADJUSTMENT")
            const updatedAdj = await tx.salaryAdjustment.findUniqueOrThrow({ where: { id: adjId } })
            await tx.salaryRecord.update({
                where: { id: record.id },
                data: { [adjustmentColumn(adjustment.type, adjustment.unit)]: { decrement: adjustment.amount } },
            })

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log(auditAction, 'SALARY', userId, {
                tx,
                userId: session.user.role !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: session.user.role === 'SUPER_ADMIN' ? session.user.id : null,
                details: {
                    adjId,
                    type: adjustment.type,
                    // Number(), not the raw Decimal — Decimal.toJSON() returns a
                    // string, which would silently change this audit field's type.
                    amount: Number(adjustment.amount),
                    unit: adjustment.unit,
                    month: adjustment.month,
                    year: adjustment.year,
                    source: adjustment.source,
                    originalReason: withoutRequestId(adjustment.reason),
                    reversalReason: reason ?? null,
                    targetUserId: userId
                }
            })

            return serializeSalaryAdjustment(updatedAdj)
        }, { timeout: 150_000 })
    }

    /** This should never have existed: a mis-keyed amount, the wrong person. */
    static async rollbackAdjustment(userId: string, adjId: string, session: any) {
        return this.undoAdjustment(userId, adjId, session, "ROLLED_BACK", "ROLLBACK_SALARY_ADJUSTMENT")
    }

    /**
     * This was right, and is now being undone: a penalty appealed, a deduction
     * waived. Audited under its own action so the history can still say which
     * of the two happened.
     */
    static async reverseAdjustment(userId: string, adjId: string, session: any, reason?: string) {
        return this.undoAdjustment(userId, adjId, session, "REVERSED", "REVERSE_SALARY_ADJUSTMENT", reason)
    }

    static async getAdjustments(userId: string) {
        const adjustments = await prisma.salaryAdjustment.findMany({
            where: { userId },
            orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }]
        })
        // Leave taken out of salary says which days, never its request's id (LATER_CHANGES_PLAN.md §7.68).
        const { leaveSpans, leaveRefs } = await import("./day-off-salary")
        const spanOf = await leaveSpans(prisma, leaveRefs(adjustments))
        return adjustments.map(a => ({
            ...serializeSalaryAdjustment(a),
            reason: withoutRequestId(a.reason),
            leave: a.source === "DAY_OFF" ? spanOf(a.sourceId, a.year, a.month) : null,
        }))
    }
}
