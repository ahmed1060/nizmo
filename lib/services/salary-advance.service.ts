import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { calendarDateStr } from "@/lib/time"
import { ownerSince } from "@/lib/owners"
import { rateAt } from "@/lib/salary-history"
import { toMinor } from "@/lib/payroll"
import { percentOf, rulesFor } from "@/lib/payroll-deductions"
import { can } from "@/lib/permissions/can"
import { holdersOf } from "@/lib/permissions/holders"
import { assertStepUp } from "@/lib/step-up"
import { optional } from "@/lib/notice"
import {
    advanceCheck, approvalCheck, consentWords, maxAmountOf, monthAfter, netPayOf, otherDebtsOf, payrollMonthKey, payrollMonthOfKey, serviceFrom, unapprovable,
    type AdvanceApproval, type AdvanceCheck, type AdvanceClosed, type AdvanceDraft, type AdvanceOffer, type ApprovalCheck, type ApprovalClosed, type ApprovalDraft, type PayrollMonth,
} from "@/lib/salary-advance"
import { balanceOf, inCardOrder, monthlyTake, type AdvanceBalance } from "@/lib/salary-advance-repay"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"
import { companyHasModule } from "./company-package"
import { SalaryAdvancePolicyService } from "./salary-advance-policy.service"
import { PayrollDeductionService } from "./payroll-deduction.service"
import { PersonDeductionService } from "./person-deduction.service"
import { PayrollPeriodService } from "./payroll-period.service"
import { AuditLogService } from "./audit-log.service"

/**
 * Asking for a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3a, PR 449;
 * DESIGN.md §5.5, Asking for a salary advance): what one person may ask for,
 * worked out from the policy, their monthly salary, its net pay and their
 * other debts; asking, checked again by the same rules (lib/salary-advance.ts)
 * in one transaction holding the person's row; and withdrawing one while it
 * waits. Approving and rejecting are step 3b's (PR 452; DESIGN.md §5.5,
 * Approving a salary advance): by the company's own approvers, never their
 * own, the Super Admin none; what may be approved worked out by asking's own
 * rules, and approving checked again by them in one transaction holding the
 * person's row, then the request's.
 */

type Db = Prisma.TransactionClient | typeof prisma

/**
 * Waiting, or approved and still being paid back: what "only one at a time"
 * counts, with their installments among their other debts. Repaid, it isn't
 * open (§7.5, step 4).
 */
const OPEN: Prisma.SalaryAdvanceWhereInput[] = [{ status: "PENDING" }, { status: "APPROVED", repaidAt: null }]

/**
 * Refused, with what the dialog says of it: why none may be asked for or
 * approved, or what's wrong under each field.
 */
export class SalaryAdvanceRefused extends Error {
    constructor(
        readonly code: "SALARY_ADVANCE_NOT_OFFERED" | "SALARY_ADVANCE_CLOSED" | "SALARY_ADVANCE_INVALID",
        readonly closed: ApprovalClosed | null = null,
        readonly errors: AdvanceCheck["errors"] | ApprovalCheck["errors"] = {},
    ) { super(code) }
}

/** Whoever decides: their own id, and their session as the step-up code reads it. */
type Decider = { user: { id: string; role: string | null | undefined; companyId?: string | null; grants?: string | null; mfaEnabled?: boolean | null; stepUpAt?: number | null } }

const nameOf = (u: { firstName: string; lastName: string | null }) => u.firstName + (u.lastName ? ` ${u.lastName}` : "")

export class SalaryAdvanceService {
    /**
     * What asking offers this person, or none where they may not ask at all:
     * the Super Admin, someone of no company or with no contract, an owner,
     * who has no payslips to pay it back from, or someone whose company
     * hasn't Payroll. Read
     * through the caller's transaction where it has one. Approving leaves the
     * one being approved out of their open advances (`exceptId`), so it's
     * measured as it was when asked for.
     */
    static async offer(userId: string, db: Db = prisma, exceptId?: string): Promise<AdvanceOffer | null> {
        const person = await db.user.findUnique({
            where: { id: userId },
            select: {
                companyId: true,
                company: { select: { timezone: true, debtRecoveryPercent: true } },
                ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } },
            },
        })
        if (!person?.companyId || !person.company) return null
        if (ownerSince(person.ownerPeriods)) return null
        const { companyId } = person
        if (!(await companyHasModule(companyId, "PAYROLL", db))) return null
        const policy = await SalaryAdvancePolicyService.view(companyId, db)
        if (!policy) return null
        // Whoever has a contract: one recorded when their account was made, which every employee has.
        const hire = await db.employmentEvent.findFirst({ where: { userId, type: "HIRED" }, orderBy: { effectiveFrom: "asc" }, select: { effectiveFrom: true } })
        if (!hire) return null
        const started = calendarDateStr(hire.effectiveFrom, person.company.timezone)
        const now = new Date()
        const today = calendarDateStr(now, person.company.timezone)

        // The first installment: this payroll month's, by when payroll closes, or next month's;
        // next month's alone where this month's payroll is approved or paid.
        const key = (await PayrollPeriodService.payrollMonthsOf(db, companyId, [today])).get(today)!
        const thisMonth = payrollMonthOfKey(key)!
        const approvedRun = await db.payrollRun.findFirst({
            where: { companyId, year: thisMonth.year, month: thisMonth.month, status: { in: ["APPROVED", "PAID"] } },
            select: { id: true },
        })
        const approved: PayrollMonth | null = approvedRun ? thisMonth : null
        const firsts = approved ? [monthAfter(thisMonth)] : [thisMonth, monthAfter(thisMonth)]

        // The monthly salary in force now, and its net pay after the payroll deductions, their own where they have them.
        const changes = await db.salaryChange.findMany({ where: { userId }, select: { monthlyAmount: true, effectiveFrom: true, reason: true, createdAt: true } })
        const rate = rateAt(changes.map(c => ({ ...c, monthlyAmount: c.monthlyAmount.toString() })), now)
        const salaryMinor = rate ? Math.max(0, toMinor(rate.monthlyAmount)) : 0
        const rules = rulesFor(await PayrollDeductionService.rules(companyId, db), (await PersonDeductionService.settings(companyId, db)).get(userId))
        const netMinor = netPayOf(salaryMinor, rules)

        // A month of their other debts: what's still owed, as a payslip takes it back, and their open advances' installments.
        const debts = await db.debt.findMany({ where: { userId, companyId, status: "OUTSTANDING" }, select: { amount: true, recoveredAmount: true } })
        const owedMinor = debts.reduce((sum, d) => sum + toMinor(d.amount.toString()) - toMinor(d.recoveredAmount.toString()), 0)
        const open = await db.salaryAdvance.findMany({
            where: { userId, OR: OPEN, ...(exceptId ? { id: { not: exceptId } } : {}) },
            orderBy: { createdAt: "desc" },
            select: { amount: true, months: true, status: true, installmentsPaid: true, settleBy: true, atEnd: true },
        })
        // Settled early by the next payroll, all that's left is a month's (§7.5, step 5a, PR 454).
        const installmentsMinor = open.reduce((sum, a) => sum + monthlyTake({
            amountMinor: toMinor(a.amount.toString()), months: a.months, taken: a.installmentsPaid, rest: a.settleBy === "PAYROLL",
            // Taken by a final settlement, no payroll takes what's left (§7.5, step 5b).
            stopped: a.atEnd === "TAKEN",
        }), 0)
        const otherDebtsMinor = otherDebtsOf({ owedMinor, netMinor, recoveryPercent: person.company.debtRecoveryPercent, installmentsMinor })

        // The months worked first count from the contract's start: their first hiring.
        const servedFrom = serviceFrom(started, policy.minServiceMonths)

        const closed: AdvanceClosed | null =
            today < servedFrom ? { reason: "SERVICE", months: policy.minServiceMonths, from: servedFrom }
                : policy.oneOpen && open.length > 0 ? { reason: "OPEN", status: open[0].status as "PENDING" | "APPROVED" }
                    : salaryMinor <= 0 ? { reason: "NO_SALARY" }
                        : netMinor <= 0 ? { reason: "NO_NET" }
                            : policy.overLimit === "BLOCK" && otherDebtsMinor >= percentOf(netMinor, policy.debtsPercent) ? { reason: "DEBTS", percent: policy.debtsPercent }
                                : null

        return {
            closed,
            salaryMinor,
            netMinor,
            otherDebtsMinor,
            maxAmountMinor: maxAmountOf(salaryMinor, policy.maxMonths),
            maxMonths: policy.maxMonths,
            installmentPercent: policy.installmentPercent,
            debtsPercent: policy.debtsPercent,
            overLimit: policy.overLimit,
            firsts,
            approved,
        }
    }

    /**
     * Asks for one, as the dialog sent it, in the language its consent was
     * shown in. Checked again by the dialog's own rules in one transaction
     * holding the person's row, so two sent at once by the same person
     * aren't both kept where only one may be open, and the second is
     * measured with the first among their other debts. What the limits were
     * measured against, which limit it's over, and the consent's words are
     * kept with it. Refused with SalaryAdvanceRefused.
     */
    static async ask(userId: string, draft: AdvanceDraft, locale: string): Promise<{ id: string }> {
        const language = locale === "ar" ? "ar" : "en"
        return prisma.$transaction(async tx => {
            await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${userId} FOR UPDATE`
            const offer = await this.offer(userId, tx)
            if (!offer) throw new SalaryAdvanceRefused("SALARY_ADVANCE_NOT_OFFERED")
            if (offer.closed) throw new SalaryAdvanceRefused("SALARY_ADVANCE_CLOSED", offer.closed)
            const check = advanceCheck(draft, offer)
            if (Object.keys(check.errors).length > 0) throw new SalaryAdvanceRefused("SALARY_ADVANCE_INVALID", null, check.errors)
            const first = payrollMonthOfKey(draft.first)!
            const person = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { companyId: true, firstName: true, lastName: true } })
            const consentText = consentWords(language === "ar" ? ar : en, check.amountMinor, language)
            const row = await tx.salaryAdvance.create({
                data: {
                    companyId: person.companyId!, userId,
                    amount: new Prisma.Decimal(check.amountMinor).div(100),
                    months: check.months,
                    firstYear: first.year, firstMonth: first.month,
                    // What was asked, kept beside what's approved.
                    askedMonths: check.months, askedFirstYear: first.year, askedFirstMonth: first.month,
                    salary: new Prisma.Decimal(offer.salaryMinor).div(100),
                    netPay: new Prisma.Decimal(offer.netMinor).div(100),
                    otherDebts: new Prisma.Decimal(offer.otherDebtsMinor).div(100),
                    overInstallment: check.over.installment,
                    overDebts: check.over.debts,
                    consentText, consentLocale: language, consentedAt: new Date(),
                },
                select: { id: true },
            })
            await AuditLogService.log("REQUEST_SALARY_ADVANCE", "SALARY_ADVANCE", row.id, {
                tx, userId,
                details: {
                    companyId: person.companyId, amount: (check.amountMinor / 100).toFixed(2), months: check.months, firstInstallment: payrollMonthKey(first),
                    overInstallment: check.over.installment, overDebts: check.over.debts,
                },
            })
            // Whoever may approve it in the company, the asker left out; never the Super Admin, who decides none.
            const approvers = await tx.user.findMany({
                where: { companyId: person.companyId!, id: { not: userId }, ...holdersOf("salary_advances.approve", "COMPANY") },
                select: { id: true },
            })
            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(
                approvers.map(a => a.id), "SALARY_ADVANCE_REQUEST",
                { key: "notice_salary_advance_requested", params: { name: nameOf(person) } },
                row.id, tx,
            )
            return row
        })
    }

    /**
     * The request, for whoever may decide it: the company's own holders of
     * Approve salary advances, never for their own. Refused as not found to
     * anyone else, the Super Admin too, so its being there isn't told.
     */
    private static async decider(id: string, session: Decider, db: Db = prisma) {
        const r = await db.salaryAdvance.findUnique({
            where: { id },
            select: {
                id: true, userId: true, companyId: true, status: true, amount: true, months: true, firstYear: true, firstMonth: true,
                askedMonths: true, askedFirstYear: true, askedFirstMonth: true,
            },
        })
        if (!r || session.user.role === "SUPER_ADMIN" || !can(session.user, "salary_advances.approve", { companyId: r.companyId, userId: r.userId })) {
            throw new Error("REQUEST_NOT_FOUND")
        }
        return r
    }

    /** What was asked: as kept beside what's approved, or the request's own terms where none was kept. */
    private static askedOf(r: { months: number; firstYear: number; firstMonth: number; askedMonths: number | null; askedFirstYear: number | null; askedFirstMonth: number | null }) {
        return {
            months: r.askedMonths ?? r.months,
            first: { year: r.askedFirstYear ?? r.firstYear, month: r.askedFirstMonth ?? r.firstMonth },
        }
    }

    /**
     * What approving offers, for the dialog: the amount asked for, what was
     * asked, and asking's offer for whoever asked, now, with this one left
     * out of their open advances; none where salary advances aren't theirs
     * now.
     */
    static async approval(id: string, session: Decider): Promise<AdvanceApproval> {
        const r = await this.decider(id, session)
        return {
            amountMinor: toMinor(r.amount.toString()),
            asked: this.askedOf(r),
            offer: await this.offer(r.userId, prisma, id),
        }
    }

    /**
     * Approves one, on the terms picked and how it's paid, after the step-up
     * code. Checked again by asking's own rules in one transaction holding
     * the person's row, as asking is, then the request's, so it's approved as
     * shown or not at all, and once: withdrawing and deciding take it only
     * while it waits. Refused with SalaryAdvanceRefused, or as not found or
     * already decided.
     */
    static async approve(id: string, session: Decider, draft: ApprovalDraft): Promise<void> {
        const r = await this.decider(id, session)
        await assertStepUp(session, "salary_advances.approve")
        await prisma.$transaction(async tx => {
            await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${r.userId} FOR UPDATE`
            const [now] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text FROM "SalaryAdvance" WHERE id = ${id} FOR UPDATE`
            if (now?.status !== "PENDING") throw new Error("REQUEST_ALREADY_DECIDED")

            const amountMinor = toMinor(r.amount.toString())
            const offer = await this.offer(r.userId, tx, id)
            if (!offer) throw new SalaryAdvanceRefused("SALARY_ADVANCE_NOT_OFFERED")
            const amountClosed = unapprovable(amountMinor, offer)
            const closed: ApprovalClosed | null = offer.closed ?? (amountClosed ? { reason: amountClosed } : null)
            if (closed) throw new SalaryAdvanceRefused("SALARY_ADVANCE_CLOSED", closed)
            const check = approvalCheck(draft, amountMinor, offer)
            if (Object.keys(check.errors).length > 0) throw new SalaryAdvanceRefused("SALARY_ADVANCE_INVALID", null, check.errors)

            const first = payrollMonthOfKey(draft.first)!
            const payMethod = draft.payMethod as "CASH" | "BANK_TRANSFER"
            const asked = this.askedOf(r)
            const changed = asked.months !== check.months || payrollMonthKey(asked.first) !== payrollMonthKey(first)
            const { count } = await tx.salaryAdvance.updateMany({
                where: { id, status: "PENDING" },
                data: {
                    status: "APPROVED", months: check.months, firstYear: first.year, firstMonth: first.month, payMethod,
                    decidedAt: new Date(), decidedById: session.user.id,
                },
            })
            if (count === 0) throw new Error("REQUEST_ALREADY_DECIDED")

            const { NotificationService } = await import("./notification.service")
            await NotificationService.notify(
                r.userId, "SALARY_ADVANCE_RESULT",
                {
                    key: "notice_salary_advance_approved",
                    params: { paid: { key: `notice_salary_advance_paid_${payMethod}` }, changed: optional("notice_salary_advance_changed", {}, changed) },
                },
                id, tx,
            )
            await AuditLogService.log("APPROVE_SALARY_ADVANCE", "SALARY_ADVANCE", id, {
                tx, userId: session.user.id,
                details: {
                    companyId: r.companyId, amount: (amountMinor / 100).toFixed(2), months: check.months, firstInstallment: payrollMonthKey(first), payMethod,
                    asked: changed ? { months: asked.months, firstInstallment: payrollMonthKey(asked.first) } : null,
                    // What the limits were measured against, now.
                    netPay: (offer.netMinor / 100).toFixed(2), otherDebts: (offer.otherDebtsMinor / 100).toFixed(2),
                    overInstallment: check.over.installment, overDebts: check.over.debts,
                },
            })
        })
    }

    /** Rejects one while it waits, with why if someone said, up to 300 characters. Asks for no code. */
    static async reject(id: string, session: Decider, reason: string | null): Promise<void> {
        const r = await this.decider(id, session)
        const why = reason?.trim() || null
        if (why && why.length > 300) throw new Error("SALARY_ADVANCE_REASON_TOO_LONG")
        await prisma.$transaction(async tx => {
            const { count } = await tx.salaryAdvance.updateMany({
                where: { id, status: "PENDING" },
                data: { status: "REJECTED", rejectionReason: why, decidedAt: new Date(), decidedById: session.user.id },
            })
            if (count === 0) throw new Error("REQUEST_ALREADY_DECIDED")
            const { NotificationService } = await import("./notification.service")
            await NotificationService.notify(
                r.userId, "SALARY_ADVANCE_RESULT",
                { key: "notice_salary_advance_rejected", params: { reason: optional("notice_reason_suffix", { reason: why ?? "" }, why) } },
                id, tx,
            )
            await AuditLogService.log("REJECT_SALARY_ADVANCE", "SALARY_ADVANCE", id, {
                tx, userId: session.user.id,
                details: { companyId: r.companyId, amount: r.amount.toFixed(2), months: r.months, reason: why },
            })
        })
    }

    /** Withdraws one's own while it waits. */
    static async withdraw(id: string, userId: string): Promise<void> {
        await prisma.$transaction(async tx => {
            const r = await tx.salaryAdvance.findUnique({ where: { id }, select: { userId: true, companyId: true, amount: true, months: true } })
            if (!r || r.userId !== userId) throw new Error("REQUEST_NOT_FOUND")
            // Only while it waits, whatever else changed it meanwhile.
            const { count } = await tx.salaryAdvance.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", withdrawnAt: new Date() } })
            if (count === 0) throw new Error("REQUEST_ALREADY_DECIDED")
            await AuditLogService.log("WITHDRAW_SALARY_ADVANCE", "SALARY_ADVANCE", id, {
                tx, userId,
                details: { companyId: r.companyId, amount: r.amount.toFixed(2), months: r.months },
            })
        })
    }

    /**
     * Their profile's card (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
     * §5.5, Paying back a salary advance): each approved one of their
     * company's, with what's paid back, what's left and the next installment,
     * due the payroll month after the company's last approved, or the one
     * it's moved to. Settled early, how and when, and what was left; and the
     * months its next installment may be moved to (step 5a, PR 454). Those
     * being paid back first. Waiting ones are on the Requests page alone.
     */
    static async balance(userId: string): Promise<{ advances: AdvanceBalance[] }> {
        const person = await prisma.user.findUnique({ where: { id: userId }, select: { companyId: true, status: true, company: { select: { timezone: true } } } })
        if (!person?.companyId || !person.company) return { advances: [] }
        const rows = await prisma.salaryAdvance.findMany({
            where: { userId, companyId: person.companyId, status: "APPROVED" },
            select: {
                id: true, amount: true, months: true, firstYear: true, firstMonth: true, installmentsPaid: true, decidedAt: true,
                movedYear: true, movedMonth: true, settleBy: true, settledAt: true, settledFrom: true,
                atEnd: true, atEndTaken: true, atEndSettlementId: true, atEndFrom: true,
            },
        })
        if (rows.length === 0) return { advances: [] }
        // The last working day of the settlements a contract's end decided them with (§7.5, step 5b).
        const endIds = [...new Set(rows.map(r => r.atEndSettlementId).filter((id): id is string => !!id))]
        const ends = new Map((endIds.length > 0
            ? await prisma.finalSettlement.findMany({ where: { id: { in: endIds } }, select: { id: true, lastWorkingDay: true } })
            : []).map(s => [s.id, s.lastWorkingDay]))
        const last = await prisma.payrollRun.findFirst({
            where: { companyId: person.companyId, status: { in: ["APPROVED", "PAID"] } },
            orderBy: [{ year: "desc" }, { month: "desc" }],
            select: { year: true, month: true },
        })
        const zone = person.company.timezone
        return {
            advances: inCardOrder(rows.map(r => balanceOf({
                id: r.id, amountMinor: toMinor(r.amount.toString()), months: r.months, taken: r.installmentsPaid,
                first: { year: r.firstYear, month: r.firstMonth },
                moved: r.movedYear !== null && r.movedMonth !== null ? { year: r.movedYear, month: r.movedMonth } : null,
                // Decided exactly when approved, and settled all at once, as the table holds them.
                approvedOn: calendarDateStr(r.decidedAt!, zone),
                settled: r.settleBy ? { by: r.settleBy, on: calendarDateStr(r.settledAt!, zone), from: r.settledFrom! } : null,
                // What a contract's end picked, and its last working day; owed once their contract has ended.
                atEnd: r.atEnd && r.atEndSettlementId && ends.has(r.atEndSettlementId) ? {
                    way: r.atEnd, takenMinor: toMinor(r.atEndTaken!.toString()), on: calendarDateStr(ends.get(r.atEndSettlementId)!, zone),
                    from: r.atEndFrom,
                } : null,
                ended: person.status === "ARCHIVED",
            }, last))),
        }
    }
}
