import { prisma } from "@/lib/prisma"
import { EXPENSE_SOURCE, salaryPaidOf } from "@/lib/expense-payslip"
import type { Prisma } from "@prisma/client"
import { previewSettlement, endOfContractInstant, leavingWindows, type SettlementAdjustmentInput } from "@/lib/employment"
import { toMajor, toMinor, valueDaysIn } from "@/lib/payroll"
import { planFinalRecovery, type RecoverableDebt } from "@/lib/debt-recovery"
import { calendarDateStr, calendarParts, startOfDayIn } from "@/lib/time"
import { daysInMonth } from "@/lib/payroll"
import { PayrollPeriodService } from "./payroll-period.service"
import { leaveDeductedLater, leaveRefs, leaveTaken } from "./day-off-salary"
import { DAY_OFF_LINE_LABEL, withoutRequestId } from "@/lib/payslip-line-label"
import { attendanceMoney, attendanceReaches, daysToSettle } from "./attendance-payroll"
import { monthKeyOf, nextMonth, paidAlready } from "@/lib/payroll-period"
import { LOCK_WAIT, lockMonths } from "./attendance-lock"
import { addDays } from "@/lib/attendance/calendar"
import { resolveTimeZone } from "@/lib/timezone"
import { EmploymentService } from "./employment.service"
import { SalaryHistoryService } from "./salary-history.service"
import { TeamHandOff } from "./team-handoff.service"
import { notifyTeamMoves } from "./team-notify.service"
import { CASH_ADVANCE_DEBT, CashAdvanceService } from "./cash-advance.service"
import { PACKAGE_FACTS } from "./company-package"
import { hasModule, resolveBundles } from "@/lib/features/bundles"
import { ownerIn } from "@/lib/owners"
import { advanceTakes, endCheck, leftOf, type EndWay } from "@/lib/salary-advance-repay"
import { AuditLogService } from "./audit-log.service"
import { changesOf } from "@/lib/audit-changes"
import { deductionLines, deductionsKept, peopleKept, rulesFor, type PayrollDeductionRule } from "@/lib/payroll-deductions"
import { PayrollDeductionService } from "./payroll-deduction.service"
import { PersonDeductionService } from "./person-deduction.service"
import { ExpenseSettlementService } from "./expense-settlement.service"

/** A salary advance being paid back, as ending a contract reads it: what's left of it, the one approved first first (§7.5, step 5b). */
type BeingPaid = { id: string; amount: Prisma.Decimal; months: number; installmentsPaid: number; atEnd: string | null; atEndTaken: Prisma.Decimal | null; decidedAt: Date | null }
const leftOfRow = (r: BeingPaid) => leftOf({
    amountMinor: toMinor(r.amount.toString()), months: r.months, taken: r.installmentsPaid, endTakenMinor: r.atEndTaken ? toMinor(r.atEndTaken.toString()) : 0,
})
const approvalOrder = (a: BeingPaid, b: BeingPaid) => (a.decidedAt?.getTime() ?? 0) - (b.decidedAt?.getTime() ?? 0) || a.id.localeCompare(b.id)

/**
 * Producing the statement that ends an employment.
 *
 * P5 built the preview and said out loud that the half it could not build was
 * the refusal — "end contract cannot complete without a settlement" needs a
 * table to persist one into, and that table is this phase's. So this is where
 * that promise is kept: settleAndEnd does both in one transaction, and there is
 * no path that ends a contract without producing the document.
 *
 * The figures are frozen here rather than recomputed on read. A settlement is a
 * statement about a moment, and a salary change entered next week must not
 * quietly rewrite what somebody was told they were owed.
 *
 * Only where the company's package includes Payroll. A settlement is
 * payroll's statement and its debts are payroll's to recover, and a company
 * without it has neither, nor a screen for them: there, ending a contract
 * records the ending alone (DESIGN.md §5.5, Dialog). Decided by the company's
 * package, whoever ends the contract.
 */
/** The instant a company's date starts, in its calendar. */
const dayStartIn = (date: string, timeZone: string) => startOfDayIn(new Date(`${date}T12:00:00Z`), timeZone)

export class SettlementService {
    /**
     * A leaver's attendance from the day after the leaving month's period to
     * their last working day: overtime and the mission allowance less what
     * lateness, early leave and absence deduct, where attendance reaches the
     * next month's payroll. Nothing where they left before the close.
     */
    static async attendanceAfterClose(companyId: string, userId: string, year: number, month: number, lastWorkingDay: string): Promise<number> {
        return (await this.afterClose(companyId, userId, year, month, lastWorkingDay))?.minor ?? 0
    }

    /**
     * What attendanceAfterClose counts, and the days it counts it over, which
     * ending the contract freezes with the settlement (Codex review on PR
     * 430). None where there are none. Read in the transaction ending the
     * contract too, holding the months' locks, as `db`.
     */
    static async afterClose(companyId: string, userId: string, year: number, month: number, lastWorkingDay: string, db: Prisma.TransactionClient = prisma): Promise<{ minor: number; from: string; to: string } | null> {
        const period = await PayrollPeriodService.periodOf(db, companyId, year, month)
        if (lastWorkingDay <= period.to) return null
        const next = nextMonth(year, month)
        const company = await db.company.findUnique({ where: { id: companyId }, select: { attendancePayrollFrom: true, timezone: true } })
        if (!attendanceReaches(company?.attendancePayrollFrom ?? null, next.year, next.month)) return null
        // A day's attendance is known once it's over: a last working day still to
        // come, or today, isn't settled until it is (review on PR 430).
        if (lastWorkingDay >= calendarDateStr(new Date(), company?.timezone ?? "UTC")) throw new Error("ATTENDANCE_NOT_OVER")
        const after = { from: addDays(period.to, 1), to: lastWorkingDay }
        // Nor while one of those days waits on a decision, as a payroll waits on its days: what's
        // undecided counts nothing, and nothing decides it once this is made (Codex review on PR 430).
        const waiting = await daysToSettle(db, companyId, after, [userId], 1)
        if (waiting.count + Object.values(waiting.requests).reduce((a, b) => a + b, 0) > 0) throw new Error("ATTENDANCE_PENDING")
        // Nor a day a later payroll already paid them for, approved before their contract's end was recorded:
        // one it froze, where it has their payslip, is that payroll's (Codex review on PR 430).
        const paidBy = (await db.payslip.findMany({
            where: { userId, excluded: false, payrollRun: { companyId, status: { in: ["APPROVED", "PAID"] } } },
            select: { payrollRunId: true },
        })).map(p => p.payrollRunId)
        const unpaid = { OR: [{ lockedByPayrollRunId: null }, { lockedByPayrollRunId: { notIn: paidBy } }] }
        const money = (await attendanceMoney(db, companyId, after, unpaid)).get(userId)
        // One a payroll froze without paying them, left out of it: freezing cleared its mission allowance, paid to
        // nobody (review on PR 288), so what it earns is derived again (Codex review on PR 430).
        const cleared = (await db.attendanceDay.findMany({
            where: { companyId, userId, lockedBySettlementId: null, lockedByPayrollRunId: { not: null, notIn: paidBy }, date: { gte: new Date(`${after.from}T00:00:00Z`), lte: new Date(`${after.to}T00:00:00Z`) } },
            select: { date: true },
        })).map(d => d.date.toISOString().slice(0, 10))
        const { AttendanceEngineService } = await import("./attendance-engine.service")
        const allowance = cleared.length > 0 ? await AttendanceEngineService.derivedAllowance(db, companyId, userId, cleared, company?.timezone ?? "UTC") : 0
        return { minor: (money ? money.overtime + money.missionAllowance - money.lateness - money.earlyLeave - money.absence : 0) + allowance, ...after }
    }

    /** The company's calendar and payroll day, and whether it settles at all, resolved once. */
    private static async policyFor(userId: string) {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { companyId: true, company: { select: { payrollDay: true, timezone: true, package: PACKAGE_FACTS } } },
        })
        if (!user) throw new Error("USER_NOT_FOUND")

        const settings = await prisma.systemSettings.findUnique({
            where: { id: "default" },
            select: { defaultTimezone: true },
        })

        return {
            companyId: user.companyId,
            payrollDay: user.company?.payrollDay ?? 25,
            timeZone: resolveTimeZone(user.company?.timezone, settings?.defaultTimezone),
            // Whether its package includes Payroll, whose statement this is. No
            // package is grandfathered, with everything, and so is no company,
            // which ending the contract refuses (USER_HAS_NO_COMPANY).
            settles: hasModule(resolveBundles(user.company?.package), "PAYROLL"),
        }
    }

    /**
     * What has actually gone out to this person for their final month.
     *
     * Reads the payslip rather than inferring from the calendar. Only a run
     * that is PAID counts: APPROVED means the figures are agreed and the money
     * has not moved, and a settlement that treats an unpaid month as paid bills
     * somebody for wages they never received.
     *
     * The net is the right figure because it is the amount that was actually
     * transferred — what a deduction took is not money they hold, and what the
     * run carried as a debt is already owed somewhere else and must not be
     * counted twice.
     *
     * Null rather than zero when there is no payslip at all: "the payroll run
     * paid them nothing" and "this company is not running payroll yet" are
     * different facts, and only the second one should fall back to a guess.
     */
    private static async paidForMonth(userId: string, year: number, month: number, db: Prisma.TransactionClient = prisma): Promise<
        | { source: "PAYSLIP"; minor: number; carriedMinor?: number }
        | { source: "RUN_NOT_PAID" }
        | { source: "NO_RUN" }
    > {
        const payslip = await db.payslip.findFirst({
            where: { userId, payrollRun: { year, month } },
            select: {
                netAmount: true,
                carriedAmount: true,
                excluded: true,
                payrollRun: { select: { status: true } },
                // Expenses it paid back, their own money, not salary (§7.25, 25b-2; Codex on PR 465).
                lines: { where: { source: EXPENSE_SOURCE }, select: { amount: true } },
            },
        })

        // No run for this month at all. Either the company does not run payroll
        // through this system yet or the month has not been built, and the
        // calendar is genuinely the only thing there is to go on.
        if (!payslip) return { source: "NO_RUN" }

        // A run exists and says the money has not moved. Deliberately not
        // treated as "paid nothing": if payday has passed, a transfer may well
        // have gone out and simply not been recorded, and guessing either way
        // puts a wrong figure on somebody's final statement. It is called out
        // instead, because "mark the month paid first" is a thing a person can
        // actually do and takes a few seconds.
        if (payslip.payrollRun.status !== "PAID") return { source: "RUN_NOT_PAID" }

        // On the register to be seen, not to be paid. An excluded row is a
        // recorded decision that nothing went out — a fact, not a guess.
        if (payslip.excluded) return { source: "PAYSLIP", minor: 0 }

        const expensesMinor = payslip.lines.reduce((sum, l) => sum + toMinor(l.amount.toString()), 0)
        // And what its deductions took beyond the net, carried as a debt (PAYSLIP_CARRY), which stands (§7.48).
        return { source: "PAYSLIP", minor: salaryPaidOf(toMinor(payslip.netAmount.toString()), expensesMinor), carriedMinor: toMinor(payslip.carriedAmount.toString()) }
    }

    /**
     * What ending on this date would settle at, with the paid figure read where
     * it can be and inferred only where it cannot.
     *
     * P5's pure preview took `paidMinor` as an argument because nothing knew
     * the payroll day yet, and P8's first version worked it out from the
     * calendar: if payday had passed, assume the whole month went out at the
     * rate in force. That assumption is wrong in the direction that overstates
     * what somebody received — it counts a month that was approved and never
     * paid, a person excluded from the run, a partial month, and a mid-month
     * rate change all as a full month's salary, and every one of those makes a
     * leaver owe back more than they should.
     *
     * P8 through P12 made it knowable. The inference survives only for a
     * company with no payroll run for that month, where there is genuinely
     * nothing to read, and the answer says which of the two it used so the
     * document can stop carrying a blanket caveat.
     */
    static async preview(userId: string, lastWorkingDay: string, advances: EndWay | null = null) {
        const { companyId, payrollDay, timeZone, settles } = await this.policyFor(userId)
        const endsAt = endOfContractInstant(lastWorkingDay, timeZone)
        // What they still hold of a cash advance (CLIENTS_PLAN.md §7.3): a debt
        // due with the settlement where there is one, and otherwise theirs
        // still, on the Cash advances tab, until its return is recorded.
        const balance = companyId ? await CashAdvanceService.heldBy(companyId, userId) : 0
        const heldMinor = toMinor(Math.max(0, balance).toFixed(2))
        // And what the company owes them in custody, below zero (LATER_CHANGES_PLAN.md §7.42): paid with the
        // settlement where there is one, and otherwise settled in cash on the Custody page.
        const custodyOwedMinor = toMinor(Math.max(0, -balance).toFixed(2))
        const expenses = companyId ? await ExpenseSettlementService.current(companyId, userId) : null
        // Where the package has no Payroll there's no statement to work out,
        // and no salary is asked for: the ending is all that's recorded.
        if (!settles) return { settles: false as const, endsAt, timeZone, cashAdvanceHeldMinor: heldMinor, waitingExpenses: expenses?.waiting ?? 0 }
        // The last working day's month, not the day after's: a contract ending on a month's last day settles that
        // month, its salary and what it recovers too (LATER_CHANGES_PLAN.md §7.42).
        const { year, month } = calendarParts(new Date(endsAt.getTime() - 1), timeZone)

        const [events, rates] = await Promise.all([
            EmploymentService.history(userId),
            SalaryHistoryService.ratesForMonth(userId, year, month, timeZone),
        ])

        // The last day worked, as an instant inside that day, for the payday
        // comparison — endsAt is already the day after.
        const lastDayInstant = new Date(endsAt.getTime() - 1)
        // The month's payday as the company has it, moved off a day off, or
        // as its run keeps it (LATER_CHANGES_PLAN.md §7.10, PR 430): paid in
        // the month after, the leaving month is never paid yet.
        const payday = companyId ? (await PayrollPeriodService.paydayOf(prisma, companyId, year, month)).date : null
        const paidDays = payday && paidAlready(calendarDateStr(lastDayInstant, timeZone), payday) ? daysInMonth(year, month) : 0

        // An owner that month has no payslip for it, and no salary to settle
        // (LATER_CHANGES_PLAN.md §7.3, PR 426): nothing earned, and nothing
        // paid to guess at.
        const periods = await prisma.ownerPeriod.findMany({ where: { userId }, select: { id: true, startsAt: true, endsAt: true } })
        const owner = ownerIn(periods, `${year}-${String(month).padStart(2, "0")}`)
        const paid = owner ? { source: "OWNER" as const } : await this.paidForMonth(userId, year, month)
        // Their payroll deductions for the month, as a payslip for it takes them (LATER_CHANGES_PLAN.md §7.12,
        // step 9c): none for an owner's month, with no salary to take them from.
        const payrollDeductions = owner || !companyId ? [] : await this.deductionsFor(companyId, userId, year, month)
        // The inference, kept for the two cases where nothing can be read: paid as a payslip pays, after its
        // deductions, so none of them comes back to them (step 9c).
        const assumedGrossMinor = paidDays === 0
            ? 0
            : valueDaysIn(year, month, paidDays, rates[rates.length - 1].monthlyMinor)
        const assumedMinor = assumedGrossMinor - deductionLines(assumedGrossMinor, payrollDeductions).reduce((sum, l) => sum + l.amountMinor, 0)
        const paidMinor = paid.source === "PAYSLIP" ? paid.minor : assumedMinor

        // Attendance after the leaving month's payroll closes (LATER_CHANGES_PLAN.md
        // §7.10, PR 430): those days are the next month's, which doesn't pay
        // them, so the settlement does, where attendance reaches that payroll.
        // The leaving month is the last working day's, a month's last day's
        // too, whose days after the close no payroll would pay either, and
        // the salary's month above is the same one (Codex review on PR 430; §7.42).
        const lastDay = calendarDateStr(lastDayInstant, timeZone)
        const leaving = { year: Number(lastDay.slice(0, 4)), month: Number(lastDay.slice(5, 7)) }
        const counted = owner || !companyId ? null : await this.afterClose(companyId, userId, leaving.year, leaving.month, lastDay)
        // And its close, kept with the settlement whether or not there are days
        // after it: moved sooner, the days in between would be in no payroll and
        // no settlement (Codex review on PR 430).
        const leavingClose = companyId ? (await PayrollPeriodService.periodOf(prisma, companyId, leaving.year, leaving.month)).to : null
        const attendanceMinor = counted?.minor ?? 0
        // The month's bonuses and deductions, as its payslip takes them (LATER_CHANGES_PLAN.md §7.47): none for an
        // owner's month, with no pay to add them to.
        const adjustments = owner ? [] : await this.adjustmentsFor(userId, year, month, endsAt)
        const carriedMinor = paid.source === "PAYSLIP" ? paid.carriedMinor ?? 0 : 0
        const preview = previewSettlement({ events, rates, endsAt, paidMinor, timeZone, owner, attendanceMinor, payrollDeductions, adjustments, carriedMinor })

        // I1: the settlement is the last moment either side can be made whole,
        // and it was the one moment the system did not look. A leaver owing
        // 3,000 and owed 8,000 was paid 8,000, and the 3,000 stayed outstanding
        // against somebody with no next month for recovery to take it from.
        //
        // Capped at what the settlement pays, so this can only ever reduce a
        // payment — never turn one into a demand. What it cannot reach stays a
        // debt, which is a thing somebody can chase or write off, rather than a
        // figure on a final statement telling a departing employee they owe
        // money.
        const dueDate = companyId ? dayStartIn(await PayrollPeriodService.nextPaydayOnOrAfter(prisma, companyId, calendarDateStr(endsAt, timeZone)), timeZone) : endsAt
        // What they still hold of a cash advance becomes a debt as the contract
        // ends (CLIENTS_PLAN.md §7.3), due with the settlement, and is recovered
        // from it as the debts already there are.
        const debts = [
            ...await this.recoverableDebtsFor(userId),
            ...(heldMinor > 0 ? [{ id: CASH_ADVANCE_DEBT, outstandingMinor: heldMinor, dueDate }] : []),
        ]
        const recovery = planFinalRecovery({ netMinor: Math.max(0, preview.netMinor), debts })

        // Their salary advances being paid back (LATER_CHANGES_PLAN.md §7.5, step 5b): whoever ends the
        // contract says whether the settlement takes what's left, after the debts, the one approved first
        // first, or the installments are kept going. Until they say, it takes none.
        const being = (await prisma.salaryAdvance.findMany({
            where: { userId, status: "APPROVED", repaidAt: null },
            select: { id: true, amount: true, months: true, installmentsPaid: true, atEnd: true, atEndTaken: true, decidedAt: true },
        })).sort(approvalOrder).map(r => ({ id: r.id, leftMinor: leftOfRow(r) })).filter(a => a.leftMinor > 0)
        const takes = advances === "TAKE" ? advanceTakes(Math.max(0, preview.netMinor) - recovery.totalMinor, being) : being.map(a => ({ id: a.id, takenMinor: 0 }))
        const advanceLeftMinor = being.reduce((sum, a) => sum + a.leftMinor, 0)
        const advanceTakenMinor = takes.reduce((sum, a) => sum + a.takenMinor, 0)
        // Reimbursements are added after salary deductions and recovery have
        // been worked out. Net a final salary overpayment only once.
        const expenseReimbursementMinor = expenses?.amountMinor ?? 0
        const netMinor = preview.netMinor + expenseReimbursementMinor + custodyOwedMinor
        const direction: typeof preview.direction = netMinor > 0 ? "COMPANY_OWES" : netMinor < 0 ? "PERSON_OWES" : "SETTLED"

        return {
            settles: true as const,
            ...preview,
            netMinor,
            direction,
            expenseReimbursementMinor,
            /** Custody the company owes them, paid with it (§7.42). */
            custodyOwedMinor,
            /** The month's bonuses and deductions as they were read, to read again as it's ended (§7.47). */
            adjustmentInputs: adjustments,
            /** The days it pays as they were read, to read again as it's ended (§7.71). */
            paidWindows: leavingWindows(events, endsAt, timeZone),
            expenseSnapshot: expenses?.snapshot ?? "",
            waitingExpenses: expenses?.waiting ?? 0,
            // The leaving month and its close, and the days it counts after it, frozen
            // with it once made (Codex review on PR 430).
            leavingMonth: leavingClose ? { ...leaving, close: leavingClose } : null,
            attendanceDays: counted ? { from: counted.from, to: counted.to } : null,
            endsAt,
            payrollDay,
            timeZone,
            // Kept as the calendar fact it always was — whether payday has come
            // round — rather than being redefined as "was anything paid". Two
            // different questions, and the screen asks the first one when it
            // explains why a figure lands the way it does.
            paydayHasPassed: paidDays > 0,
            // Which of the three this figure is, so the screen can say a true
            // thing rather than one blanket caveat: read from the payslip that
            // was paid, inferred because no run exists, or inferred while a run
            // for that month sits unpaid — the last being the one somebody
            // should resolve before signing anything. Or none of them: an
            // owner's month, with no salary to settle.
            paidSource: paid.source,
            /** The deductions it was worked out with, read again holding the company as it's made (step 9c). */
            payrollDeductionRules: payrollDeductions,
            dueDate,
            /** What they still hold of a cash advance, which becomes a debt; in debtsOutstandingMinor too. */
            cashAdvanceHeldMinor: heldMinor,
            // The debt picture, reported separately from the employment
            // arithmetic above so the statement's own sums still add up.
            debtsOutstandingMinor: debts.reduce((sum, d) => sum + d.outstandingMinor, 0),
            debtRecoveredMinor: recovery.totalMinor,
            debtAllocations: recovery.allocations,
            /** What's left of their salary advances being paid back, what it takes of each as answered, and what stays owed. */
            salaryAdvances: {
                way: advances,
                leftMinor: advanceLeftMinor,
                takenMinor: advanceTakenMinor,
                owedMinor: advanceLeftMinor - advanceTakenMinor,
                items: being.map((a, i) => ({ id: a.id, leftMinor: a.leftMinor, takenMinor: takes[i].takenMinor })),
            },
            /** What actually gets paid once the debts, and what it takes of their salary advances, are taken. Never below zero. */
            payableMinor: Math.max(0, netMinor) - recovery.totalMinor - advanceTakenMinor,
        }
    }

    /**
     * The month's bonuses and deductions, as its payslip reads them
     * (LATER_CHANGES_PLAN.md §7.47): those in force, in days or an amount.
     *
     * Leave taken out of salary is only its days up to their last working day
     * (§7.70), a later month's too (§7.68): a day after the leaving month's
     * payroll closed is the next month's, which has no payslip for them.
     *
     * A day of leave that a suspension took out of pay isn't taken again (§7.69).
     */
    private static async adjustmentsFor(userId: string, year: number, month: number, endsAt: Date, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<SettlementAdjustmentInput[]> {
        const rows = await db.salaryAdjustment.findMany({
            where: { userId, year, month, status: "ACTIVE" },
            orderBy: { createdAt: "asc" },
            select: { type: true, amount: true, unit: true, reason: true, source: true, sourceId: true },
        })
        const taken = await leaveTaken(db, leaveRefs(rows))
        const theirs = rows.map((a): SettlementAdjustmentInput => {
            const type = a.type === "BONUS" ? "BONUS" as const : "DEDUCTION" as const
            const reason = withoutRequestId(a.reason)
            if (a.unit === "EGP") return { type, reason, fixedMinor: toMinor(a.amount.toString()) }
            if (a.source !== "DAY_OFF") return { type, reason, days: Number(a.amount) }
            const row = { sourceId: a.sourceId, year, month, amount: Number(a.amount) }
            const { days, leave } = taken(row, endsAt)
            const payslipDays = taken(row).days
            return { type, reason, ...(leave ? { leave } : {}), days, ...(payslipDays !== days ? { payslipDays } : {}) }
        })
        const later = await leaveDeductedLater(db, userId, year, month, endsAt)
        return [...theirs, ...later.map((l): SettlementAdjustmentInput => ({ type: "DEDUCTION", reason: DAY_OFF_LINE_LABEL, leave: l.leave, days: l.days }))]
    }

    /**
     * Their payroll deductions for a month, as its payslip takes them
     * (LATER_CHANGES_PLAN.md §7.12, step 9c): as the month was approved with,
     * where it was, so what a paid payslip took and what the settlement takes
     * are alike; otherwise as they are, their own in the company's place.
     */
    private static async deductionsFor(companyId: string, userId: string, year: number, month: number, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<PayrollDeductionRule[]> {
        const run = await db.payrollRun.findUnique({
            where: { companyId_month_year: { companyId, month, year } },
            select: { status: true, payrollDeductions: true, personDeductions: true },
        })
        if (run && run.status !== "DRAFT") return rulesFor(deductionsKept(run.payrollDeductions), peopleKept(run.personDeductions).get(userId))
        return rulesFor(await PayrollDeductionService.rules(companyId, db), (await PersonDeductionService.settings(companyId, db)).get(userId))
    }

    /** Everything this person still owes, as the recovery planner needs it. */
    private static async recoverableDebtsFor(userId: string): Promise<RecoverableDebt[]> {
        const debts = await prisma.debt.findMany({
            where: { userId, status: "OUTSTANDING" },
            select: { id: true, amount: true, recoveredAmount: true, dueDate: true },
        })
        return debts
            .map(d => ({
                id: d.id,
                outstandingMinor: toMinor(d.amount.toString()) - toMinor(d.recoveredAmount.toString()),
                dueDate: d.dueDate,
            }))
            .filter(d => d.outstandingMinor > 0)
    }

    /**
     * End the contract and produce the settlement, or do neither.
     *
     * One transaction, deliberately. A contract ended with no statement leaves
     * somebody locked out and owed an amount nobody has written down; a
     * statement with no ended contract is a document about something that did
     * not happen. Both halves or nothing.
     *
     * Where the company's package has no Payroll, there's no statement to
     * produce, and the ending is all that's recorded, its team handed over as
     * ever: no settlement, no debt, and none of theirs recovered. What they
     * still hold of a cash advance stays on it, to be returned.
     */
    static async settleAndEnd(input: {
        userId: string
        lastWorkingDay: string
        reason?: string
        createdById?: string | null
        /** Role of whoever is ending it, for the hand-off's audit entry. */
        actorRole?: string | null
        /** Their name, on the cash advance entry that becomes a debt. */
        actorName?: string | null
        /**
         * Where their team goes if they lead one: absent until somebody has
         * answered (refused with LEADER_HAS_REPORTS), null to leave them
         * unassigned, an id to move them. See TeamHandOff.
         */
        reassignReportsTo?: string | null
        /**
         * What happens to what's left of their salary advances being paid back
         * (§7.5, step 5b): taken by the settlement, or the installments kept
         * going. Asked of whoever ends it where there's any left.
         */
        salaryAdvances?: string | null
        /**
         * What's left of them as End contract showed it, in minor units, none
         * if it showed none: ending is refused as changed unless it's what's
         * left as it's recorded, so nobody's taken, or kept, with figures
         * nobody saw (Codex review on PR 455).
         */
        salaryAdvancesLeft?: number | null
        /**
         * What its payroll deductions came to as End contract showed them, in
         * minor units, none if it showed none (LATER_CHANGES_PLAN.md §7.12,
         * step 9c): ending is refused as changed unless it's what they come to
         * as they're read, holding the company.
         */
        payrollDeductionsShown?: number | null
        /** Which approved reimbursements and amounts were shown in End contract. */
        expenseSnapshot?: string | null
        /** The custody the company owes them as End contract showed it, in minor units (§7.42). */
        custodyOwedShown?: number | null
        /**
         * What the month's bonuses and deductions came to as End contract
         * showed them, bonuses less deductions, in minor units (§7.47).
         */
        adjustmentsShown?: number | null
        /** The days worked as End contract showed them, without suspended days taken out of pay (§7.71). */
        daysWorkedShown?: number | null
    }) {
        // Their days after the leaving month's payroll closed, measured first, as
        // the nightly job would: the last of them may be yesterday, not yet
        // turned into a measured day (review on PR 430).
        const { companyId: measuredIn } = await this.policyFor(input.userId)
        const measured = measuredIn && /^\d{4}-\d{2}-\d{2}$/.test(input.lastWorkingDay)
            ? await prisma.company.findUnique({ where: { id: measuredIn }, select: { attendancePayrollFrom: true } })
            : null
        if (measuredIn && measured?.attendancePayrollFrom) {
            const { AttendanceEngineService } = await import("./attendance-engine.service")
            await AttendanceEngineService.recomputeMonth(measuredIn, input.lastWorkingDay.slice(0, 7), [input.userId])
        }
        const way = endCheck(input.salaryAdvances) ? null : input.salaryAdvances as EndWay
        const preview = await this.preview(input.userId, input.lastWorkingDay, way)
        const { companyId } = await this.policyFor(input.userId)
        if (!companyId) throw new Error("USER_HAS_NO_COMPANY")
        if (preview.waitingExpenses > 0) throw new Error("SETTLEMENT_EXPENSES_WAITING")
        // What's left of their salary advances is asked about, never assumed (§7.5, step 5b).
        if (preview.settles && preview.salaryAdvances.leftMinor > 0 && !way) throw new Error("SALARY_ADVANCES_UNANSWERED")

        // Ending a leader's contract takes them away from their team as surely
        // as demoting them does, and used to skip the question entirely: the
        // team stayed pointing at an archived account, visible to no leader.
        // Asked here rather than in the route, so no way of ending a contract
        // can skip it. Settled before anything is written — a refusal after
        // the settlement would be a statement for a contract that did not end.
        //
        // The team moves when the ending is recorded, not on the leaving date.
        // Until then the leader is still working, but from here on the team
        // needs somebody who will still be there after it.
        const rehome = await TeamHandOff.plan({ id: input.userId, companyId }, input.reassignReportsTo)

        const result = await prisma.$transaction(async (tx) => {
            // What it counts after the leaving month's close is frozen with it (Codex review on PR 430). Under that
            // month's lock and the next's, the close is the one it counted from, and kept on the month's run, days
            // after it or none, so a change of the settings or of payday never counts those days again, nor leaves
            // out any.
            const leaving = preview.settles ? preview.leavingMonth : null
            const counted = preview.settles ? preview.attendanceDays : null
            const countedMinor = preview.settles ? preview.attendanceMinor : 0
            if (leaving) {
                const after = nextMonth(leaving.year, leaving.month)
                const month = monthKeyOf(leaving.year, leaving.month)
                await lockMonths(tx, companyId, [month, monthKeyOf(after.year, after.month)])
                if ((await PayrollPeriodService.periodOf(tx, companyId, leaving.year, leaving.month)).to !== leaving.close) throw new Error("PAYROLL_PERIOD_CHANGED")
                if (counted) {
                    // And those days read again holding the locks, rebuilt first: a correction made since the
                    // preview, its rebuild still to come, would otherwise be frozen with the figure before it, as
                    // would a decision still to make.
                    const { AttendanceEngineService } = await import("./attendance-engine.service")
                    await AttendanceEngineService.recomputeMonthIn(tx, companyId, month, preview.timeZone, calendarDateStr(new Date(), preview.timeZone), [input.userId])
                    const now = await this.afterClose(companyId, input.userId, leaving.year, leaving.month, counted.to, tx)
                    if (!now || now.minor !== countedMinor || now.from !== counted.from) throw new Error("ATTENDANCE_CHANGED")
                }
                const run = await tx.payrollRun.findUnique({ where: { companyId_month_year: { companyId, month: leaving.month, year: leaving.year } }, select: { periodEnd: true } })
                if (!run?.periodEnd) {
                    const periodEnd = new Date(`${leaving.close}T00:00:00Z`)
                    const { payday } = await PayrollPeriodService.settings(tx, companyId)
                    await tx.payrollRun.upsert({
                        where: { companyId_month_year: { companyId, month: leaving.month, year: leaving.year } },
                        update: { periodEnd },
                        create: { companyId, month: leaving.month, year: leaving.year, payrollDay: payday.day, periodEnd },
                    })
                }
            }

            // Their payroll deductions read again holding the company (LATER_CHANGES_PLAN.md §7.12, step 9c), as
            // saving them holds it: changed while this was worked out, it's worked out again. Shared, as a
            // month's approval holds it, after the months' locks and before the person's row.
            if (preview.settles) {
                await tx.$executeRaw`SELECT 1 FROM "Company" WHERE id = ${companyId} FOR SHARE`
                const now = await this.deductionsFor(companyId, input.userId, preview.year, preview.month, tx)
                if (JSON.stringify(now) !== JSON.stringify(preview.payrollDeductionRules)) throw new Error("PAYROLL_DEDUCTIONS_CHANGED")
                // And as End contract showed them: worked out afresh here, a change since would otherwise end it
                // with figures nobody saw.
                if ((input.payrollDeductionsShown ?? 0) !== preview.payrollDeductionsMinor) throw new Error("PAYROLL_DEDUCTIONS_CHANGED")

                // The days it pays read again under the months' locks, which deciding someone's suspended days takes
                // (§7.71): decided while this was worked out, or since End contract showed them, it's worked out
                // again. An owner's month pays none.
                if (preview.paidSource !== "OWNER") {
                    const windows = leavingWindows(await EmploymentService.history(input.userId, tx), preview.endsAt, preview.timeZone)
                    if (JSON.stringify(windows) !== JSON.stringify(preview.paidWindows)) throw new Error("SETTLEMENT_DAYS_CHANGED")
                    if (input.daysWorkedShown != null && input.daysWorkedShown !== preview.daysWorked) throw new Error("SETTLEMENT_DAYS_CHANGED")
                }

                // What the month's payslip paid them read again under the months' locks, which rolling back Mark as
                // paid takes (§7.85): put back while this was worked out, it's worked out again, never taking off
                // money the month no longer says was paid (Codex on PR 683).
                if (preview.paidSource !== "OWNER") {
                    const paid = await this.paidForMonth(input.userId, preview.year, preview.month, tx)
                    const changed = paid.source === "PAYSLIP"
                        ? preview.paidSource !== "PAYSLIP" || paid.minor !== preview.paidMinor || (paid.carriedMinor ?? 0) !== preview.carriedMinor
                        : preview.paidSource === "PAYSLIP"
                    if (changed) throw new Error("SETTLEMENT_PAID_CHANGED")
                }

                // The month's bonuses and deductions read again under the months' locks, which adding one takes
                // (§7.47): one added or cancelled while this was worked out, it's worked out again, and as End
                // contract showed them.
                // None for an owner's month, as worked out (Codex review on PR 530).
                const adjustments = preview.paidSource === "OWNER" ? [] : await this.adjustmentsFor(input.userId, preview.year, preview.month, preview.endsAt, tx)
                if (JSON.stringify(adjustments) !== JSON.stringify(preview.adjustmentInputs)) throw new Error("SETTLEMENT_ADJUSTMENTS_CHANGED")
                if ((input.adjustmentsShown ?? 0) !== preview.adjustmentsMinor) throw new Error("SETTLEMENT_ADJUSTMENTS_CHANGED")
            }

            // Their salary advances being paid back, held and read again as the settlement counted them (§7.5,
            // step 5b), after the months' locks as a month's approval holds them: one an approval took an
            // installment of, or that was settled, meanwhile isn't settled with figures that aren't its own.
            // The person's row first, as asking for one and approving it hold it, so one approved while this
            // was worked out is waited for and counted too (Codex review on PR 455). Held as an update of the row
            // holds it, waiting for those and for Settle early and Move, which hold it first too, but not for
            // what only points at them: a month's approval holding their salary advances writes their payslip,
            // and isn't waited on in a circle (Codex review on PR 455).
            await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${input.userId} FOR NO KEY UPDATE`
            const held = preview.settles ? (await tx.$queryRaw<BeingPaid[]>`
                SELECT id, amount, months, "installmentsPaid", "atEnd"::text AS "atEnd", "atEndTaken", "decidedAt" FROM "SalaryAdvance"
                WHERE "userId" = ${input.userId} AND status = 'APPROVED' AND "repaidAt" IS NULL ORDER BY id FOR UPDATE`).sort(approvalOrder) : []
            if (preview.settles) {
                const now = held.map(r => ({ id: r.id, leftMinor: leftOfRow(r) })).filter(a => a.leftMinor > 0)
                const counted = preview.salaryAdvances.items
                if (now.length !== counted.length || now.some((a, i) => a.id !== counted[i].id || a.leftMinor !== counted[i].leftMinor)) {
                    throw new Error("SALARY_ADVANCES_CHANGED")
                }
                // And what's left as End contract showed it, the answer picked for it: one approved while it was
                // open is in the settlement worked out here, not in the one confirmed (Codex review on PR 455).
                if ((input.salaryAdvancesLeft ?? 0) !== now.reduce((sum, a) => sum + a.leftMinor, 0)) throw new Error("SALARY_ADVANCES_CHANGED")
            }

            // Keep payroll approval's order: salary advances before expenses.
            const expenses = await ExpenseSettlementService.hold(tx, companyId, input.userId)
            if (expenses.waiting > 0) throw new Error("SETTLEMENT_EXPENSES_WAITING")
            if (preview.settles && (expenses.snapshot !== preview.expenseSnapshot || expenses.snapshot !== (input.expenseSnapshot ?? ""))) {
                throw new Error("SETTLEMENT_EXPENSES_CHANGED")
            }
            // The custody the company owes them, as End contract showed it (§7.42); checked again as it's paid.
            if (preview.settles && (input.custodyOwedShown ?? 0) !== (preview.custodyOwedMinor ?? 0)) throw new Error("CASH_ADVANCE_CHANGED")

            if (rehome) {
                await TeamHandOff.apply(tx, input.userId, rehome, {
                    id: input.createdById ?? input.userId,
                    role: input.actorRole,
                })
            }

            const statusOf = async () => (await tx.user.findUnique({ where: { id: input.userId }, select: { status: true } }))?.status
            const statusBefore = await statusOf()
            const event = await EmploymentService.record({
                userId: input.userId,
                type: "CONTRACT_ENDED",
                effectiveFrom: preview.endsAt,
                reason: input.reason,
                createdById: input.createdById,
            }, tx)
            // Their status changes now where the date has arrived, and on it otherwise (SYSTEM_EMPLOYMENT_STATUS).
            const statusAfter = await statusOf()
            const logEnd = (settled: { settlementId?: string; payable?: string }, links: { type: string; id: string }[]) =>
                AuditLogService.log("END_CONTRACT", "USER", input.userId, {
                    tx, companyId,
                    userId: input.actorRole === "SUPER_ADMIN" ? null : input.createdById ?? null,
                    superAdminId: input.actorRole === "SUPER_ADMIN" ? input.createdById ?? null : null,
                    ...changesOf({ status: statusBefore }, { status: statusAfter }),
                    details: { lastWorkingDay: input.lastWorkingDay, reason: input.reason, ...settled },
                    links: [{ type: "EMPLOYMENT_EVENT", id: event.id }, ...links],
                })

            if (!preview.settles) {
                await logEnd({}, [])
                return { event, settlement: null, debt: null, advanceDebt: null, preview }
            }

            const settlement = await tx.finalSettlement.create({
                data: {
                    userId: input.userId,
                    companyId,
                    lastWorkingDay: new Date(preview.endsAt.getTime() - 1),
                    earnedAmount: toMajor(preview.earnedMinor),
                    paidAmount: toMajor(preview.paidMinor),
                    netAmount: toMajor(preview.netMinor),
                    attendanceAmount: toMajor(preview.attendanceMinor),
                    expenseReimbursementAmount: toMajor(preview.expenseReimbursementMinor),
                    custodyOwedAmount: toMajor(preview.custodyOwedMinor ?? 0),
                    debtRecoveredAmount: toMajor(preview.debtRecoveredMinor),
                    salaryAdvanceTakenAmount: toMajor(preview.salaryAdvances.takenMinor),
                    salaryAdvanceOwedAmount: toMajor(preview.salaryAdvances.owedMinor),
                    // Each payroll deduction it took, kept as it was taken (§7.12, step 9c).
                    payrollDeductions: preview.payrollDeductions.map(l => ({ source: l.source, sourceId: l.sourceId, label: l.label, amount: toMajor(l.amountMinor) })),
                    // The month's bonuses and deductions, kept as they were taken (§7.47).
                    adjustments: preview.adjustments.map(a => ({ type: a.type, reason: a.reason, days: a.days, amount: toMajor(a.amountMinor), ...(a.leave ? { leave: a.leave } : {}) })),
                    carriedAmount: toMajor(preview.carriedMinor),
                    dueDate: preview.dueDate,
                    reason: input.reason ?? null,
                    createdById: input.createdById ?? null,
                },
            })
            await ExpenseSettlementService.reserve(tx, expenses.approved.map(e => e.id), settlement, {
                userId: input.actorRole === "SUPER_ADMIN" ? null : input.createdById ?? null,
                superAdminId: input.actorRole === "SUPER_ADMIN" ? input.createdById ?? null : null,
            })
            if (counted) {
                await tx.attendanceDay.updateMany({
                    // Not one a payroll froze: that payroll's already (Codex review on PR 430).
                    where: { companyId, userId: input.userId, lockedByPayrollRunId: null, date: { gte: new Date(`${counted.from}T00:00:00Z`), lte: new Date(`${counted.to}T00:00:00Z`) } },
                    data: { lockedBySettlementId: settlement.id },
                })
            }

            // What the company owes them in custody is paid with it, and recorded as settled (§7.42), so
            // nothing is left on their custody; before a debt is made of what they hold, which is then none.
            await CashAdvanceService.settleAtEnd(tx, companyId, input.userId, toMajor(preview.custodyOwedMinor ?? 0), settlement.id, {
                id: input.createdById ?? input.userId, name: input.actorName, superAdmin: input.actorRole === "SUPER_ADMIN",
            })

            // What they still hold of a cash advance becomes a debt (CLIENTS_PLAN.md
            // §7.3), as much as the preview counted, and is paid down below as
            // its plan has it.
            const advanceDebt = await CashAdvanceService.toDebt(tx, companyId, input.userId, toMajor(preview.cashAdvanceHeldMinor), {
                dueDate: preview.dueDate,
                by: { id: input.createdById ?? input.userId, name: input.actorName },
            })

            // The debts this settlement paid down, closed here rather than left
            // for a recovery that will never come — the person has no next
            // month. Driven off the plan the preview produced, so the figure on
            // the statement and the figure taken are the same one.
            for (const allocation of preview.debtAllocations) {
                const debtId = allocation.debtId === CASH_ADVANCE_DEBT ? advanceDebt?.id : allocation.debtId
                const existing = debtId ? await tx.debt.findUnique({ where: { id: debtId } }) : null
                // Vanished or closed since the preview. Skipped rather than
                // failed: the settlement's own figures are already correct, and
                // refusing to end somebody's contract over a stale row helps
                // nobody.
                if (!existing || existing.status !== "OUTSTANDING") continue

                const recovered = Number(existing.recoveredAmount) + toMajor(allocation.amountMinor)
                await tx.debt.update({
                    where: { id: existing.id },
                    data: {
                        recoveredAmount: recovered,
                        ...(recovered >= Number(existing.amount) && {
                            status: "SETTLED",
                            settledAt: new Date(),
                        }),
                    },
                })
            }

            // Each salary advance as answered (§7.5, step 5b). Taken, what the settlement took is kept on it, and
            // in full it's repaid; in part, or once taken before, the rest is owed and no payroll takes it again.
            // Taken, the installment it took it from is kept, so the card counts only what payslips took as
            // paid back by them (Codex review on PR 455): the same however often it's ended, as no payroll
            // takes one taken. Kept, nothing changes but the answer: no payslip takes an installment once
            // they've left.
            for (const item of preview.salaryAdvances.items) {
                const row = held.find(r => r.id === item.id)!
                const before = row.atEndTaken ? toMinor(row.atEndTaken.toString()) : 0
                const repaid = way === "TAKE" && item.takenMinor >= item.leftMinor
                const atEnd = way === "TAKE" || row.atEnd === "TAKEN" ? "TAKEN" : "KEPT"
                await tx.salaryAdvance.update({
                    where: { id: item.id },
                    data: {
                        atEnd, atEndSettlementId: settlement.id, atEndTaken: toMajor(before + item.takenMinor),
                        atEndFrom: atEnd === "TAKEN" ? row.installmentsPaid + 1 : null,
                        ...(repaid ? { installmentsPaid: row.months, repaidAt: new Date() } : {}),
                    },
                })
                // A Super Admin's is theirs, not a person's in the company's (Codex review on PR 455).
                await AuditLogService.log("SALARY_ADVANCE_AT_CONTRACT_END", "SALARY_ADVANCE", item.id, {
                    tx,
                    userId: input.actorRole === "SUPER_ADMIN" ? null : input.createdById ?? null,
                    superAdminId: input.actorRole === "SUPER_ADMIN" ? input.createdById ?? null : null,
                    details: {
                        companyId, amount: row.amount.toFixed(2), months: row.months, left: toMajor(item.leftMinor).toFixed(2),
                        takenBySettlement: toMajor(item.takenMinor).toFixed(2), owed: toMajor(item.leftMinor - item.takenMinor).toFixed(2),
                        atContractEnd: way, settlementId: settlement.id,
                    },
                })
            }

            // A settlement the person owes is money to collect, and it joins the
            // one queue rather than living only inside a document somebody has
            // to remember to read.
            const debt = preview.netMinor < 0
                ? await tx.debt.create({
                    data: {
                        userId: input.userId,
                        companyId,
                        amount: toMajor(-preview.netMinor),
                        source: "SETTLEMENT",
                        sourceId: settlement.id,
                        dueDate: preview.dueDate,
                        reason: input.reason ?? null,
                    },
                })
                : null

            await logEnd({ settlementId: settlement.id, payable: toMajor(preview.payableMinor).toFixed(2) }, [
                { type: "FINAL_SETTLEMENT", id: settlement.id },
                ...[debt, advanceDebt].flatMap(owed => owed ? [{ type: "DEBT", id: owed.id }] : []),
            ])

            return { event, settlement, debt, advanceDebt, preview }
        }, LOCK_WAIT)

        // News, after the commit, as every other hand-off does it.
        await notifyTeamMoves(TeamHandOff.moves(input.userId, rehome))

        return result
    }

    static async forUser(userId: string) {
        return prisma.finalSettlement.findMany({
            where: { userId },
            orderBy: { lastWorkingDay: "desc" },
        })
    }

    /** What is outstanding, oldest due first — a queue rather than a pile. */
    static async outstandingDebts(companyId: string) {
        return prisma.debt.findMany({
            where: { companyId, status: "OUTSTANDING" },
            orderBy: { dueDate: "asc" },
            include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
        })
    }
}
