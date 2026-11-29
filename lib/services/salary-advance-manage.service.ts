import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { can } from "@/lib/permissions/can"
import { assertStepUp } from "@/lib/step-up"
import { toMinor } from "@/lib/payroll"
import { payrollMonthKey, payrollMonthOfKey, type PayrollMonth } from "@/lib/salary-advance"
import { isOwed, leftOf, moveMonths, nextPayrollMonth, settleCheck, shownSettleBy, type SettleWay } from "@/lib/salary-advance-repay"
import { AuditLogService } from "./audit-log.service"

/**
 * Managing a salary advance (LATER_CHANGES_PLAN.md §7.5, step 5a; DESIGN.md
 * §5.5, Managing a salary advance), from the Salary advances card of the
 * person's profile: settling it early, received in cash or by bank transfer,
 * repaid then, or by the next payroll, which takes all that's left in one
 * line; and moving its next installment to a later payroll month, the rest
 * following one a month. With Manage salary advances at their company, never
 * on one's own; the Super Admin manages none, as they approve none.
 *
 * Each is checked again after the step-up code, in one transaction holding
 * the person, as ending their contract does, then the salary advance, against
 * what the dialog showed: the installments taken,
 * how it's settled, and the payroll month its next is due in (Codex review on
 * PR 454). A month's approval holds the company's salary advances being paid
 * back first (SalaryAdvanceRepayService.hold), so the two take turns, and one
 * whose installment was taken, or that was settled or moved, or whose month
 * was approved, meanwhile is refused as changed.
 */

type Db = Prisma.TransactionClient | typeof prisma

/** Whoever manages: their own id, and their session as the step-up code reads it. */
type Manager = { user: { id: string; role: string | null | undefined; companyId?: string | null; grants?: string | null; mfaEnabled?: boolean | null; stepUpAt?: number | null } }

/** What the dialog showed of it: the installments taken, how it's settled, if it is, and the payroll month its next is due in. */
export type Shown = { taken: number; settled: string | null; due: string; left: number }

/** The salary advance as the transaction holds it. */
type Held = {
    status: string; amount: Prisma.Decimal; months: number; firstYear: number; firstMonth: number; installmentsPaid: number
    repaidAt: Date | null; settleBy: string | null; movedYear: number | null; movedMonth: number | null
    atEnd: string | null; atEndTaken: Prisma.Decimal | null; userId: string
}

const SELECT = Prisma.sql`SELECT status::text AS status, amount, months, "firstYear", "firstMonth", "installmentsPaid", "repaidAt", "settleBy"::text AS "settleBy", "movedYear", "movedMonth", "atEnd"::text AS "atEnd", "atEndTaken", "userId" FROM "SalaryAdvance"`

export class SalaryAdvanceManageService {
    /**
     * The salary advance, for whoever may manage it: an approved one of the
     * company's, for a holder of Manage salary advances there, never their
     * own. Refused as not found to anyone else, the Super Admin too, so its
     * being there isn't told.
     */
    private static async manager(id: string, session: Manager, db: Db = prisma) {
        const r = await db.salaryAdvance.findUnique({ where: { id }, select: { id: true, userId: true, companyId: true, status: true } })
        if (!r || r.status !== "APPROVED" || session.user.role === "SUPER_ADMIN" || !can(session.user, "salary_advances.manage", { companyId: r.companyId, userId: r.userId })) {
            throw new Error("SALARY_ADVANCE_NOT_FOUND")
        }
        return r
    }

    /**
     * Holds it, and refuses it as changed unless it's being paid back as the
     * dialog showed it: as many taken, settled the same way or not at all,
     * and its next due in the same payroll month, or owed, with none due,
     * since their contract ended (§7.5, step 5b).
     *
     * The person first, as ending their contract holds them before their
     * salary advances, so the two never wait on each other in a circle: held
     * as an update of the row holds it, which doesn't wait for a month's
     * approval writing what only points at them (Codex review on PR 455).
     */
    private static async hold(tx: Prisma.TransactionClient, id: string, companyId: string, userId: string, shown: Shown) {
        await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`
        const [now] = await tx.$queryRaw<Held[]>`${SELECT} WHERE id = ${id} FOR UPDATE`
        if (!now || now.status !== "APPROVED" || now.repaidAt || now.installmentsPaid !== shown.taken) throw new Error("SALARY_ADVANCE_CHANGED")
        // What's left as shown, which a later final settlement may have taken more of (Codex review on PR 455).
        const left = leftOf({
            amountMinor: toMinor(now.amount.toString()), months: now.months, taken: now.installmentsPaid,
            endTakenMinor: now.atEndTaken ? toMinor(now.atEndTaken.toString()) : 0,
        })
        if (left !== shown.left) throw new Error("SALARY_ADVANCE_CHANGED")
        // How it's settled as the card shows it, kept while payroll may take it, still by payroll (Codex review on PR 455).
        const person = await tx.user.findUnique({ where: { id: now.userId }, select: { status: true } })
        const ended = person?.status === "ARCHIVED"
        const settled = shownSettleBy(now.settleBy, now.atEnd, ended)
        if (settled !== shown.settled) throw new Error("SALARY_ADVANCE_CHANGED")
        const owed = isOwed({ repaid: false, atEnd: now.atEnd ? { way: now.atEnd as "TAKEN" | "KEPT" } : null, ended })
        const last = await this.lastApproved(tx, companyId)
        const first = { year: now.firstYear, month: now.firstMonth }
        const moved = now.movedYear !== null && now.movedMonth !== null ? { year: now.movedYear, month: now.movedMonth } : null
        const due = nextPayrollMonth(moved ?? first, last)
        if ((owed ? "" : payrollMonthKey(due)) !== shown.due) throw new Error("SALARY_ADVANCE_CHANGED")
        return { now, last, first, moved, due, owed, settled, left }
    }

    /** The company's last approved payroll month, read in the transaction holding the salary advance. */
    private static async lastApproved(tx: Prisma.TransactionClient, companyId: string): Promise<PayrollMonth | null> {
        return tx.payrollRun.findFirst({
            where: { companyId, status: { in: ["APPROVED", "PAID"] } },
            orderBy: [{ year: "desc" }, { month: "desc" }],
            select: { year: true, month: true },
        })
    }

    private static async tell(tx: Prisma.TransactionClient, userId: string, id: string, key: "notice_salary_advance_settled" | "notice_salary_advance_moved") {
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notify(userId, "SALARY_ADVANCE_MANAGED", { key, params: {} }, id, tx)
    }

    /**
     * Settles it early: received in cash or by bank transfer, it's repaid
     * now, all its installments counted; by payroll, the next month that
     * takes an installment takes all that's left, and approving it marks it
     * repaid. Once: settled, it isn't offered again.
     */
    static async settle(id: string, session: Manager, input: { by: string } & Shown): Promise<void> {
        const r = await this.manager(id, session)
        if (settleCheck(input.by)) throw new Error("SALARY_ADVANCE_SETTLE_INVALID")
        const by = input.by as SettleWay
        await assertStepUp(session, "salary_advances.manage")
        await prisma.$transaction(async tx => {
            const { now, owed, settled, left } = await this.hold(tx, id, r.companyId, r.userId, input)
            if (settled) throw new Error("SALARY_ADVANCE_CHANGED")
            // Owed since their contract ended, no payroll takes it: it's received, or not at all (§7.5, step 5b).
            if (owed && by === "PAYROLL") throw new Error("SALARY_ADVANCE_SETTLE_INVALID")
            const at = new Date()
            const received = by !== "PAYROLL"
            await tx.salaryAdvance.update({
                where: { id },
                data: {
                    settleBy: by, settledAt: at, settledFrom: now.installmentsPaid + 1,
                    ...(received ? { installmentsPaid: now.months, repaidAt: at } : {}),
                },
            })
            await this.tell(tx, r.userId, id, "notice_salary_advance_settled")
            await AuditLogService.log("SETTLE_SALARY_ADVANCE", "SALARY_ADVANCE", id, {
                tx, userId: session.user.id,
                details: {
                    companyId: r.companyId, amount: now.amount.toFixed(2), months: now.months, fromInstallment: now.installmentsPaid + 1,
                    left: (left / 100).toFixed(2), settledBy: by,
                },
            })
        })
    }

    /**
     * Moves its next installment to a payroll month offered: one of the 12
     * from the first it may be taken in, never before its first installment's,
     * nor the one it's due in. The rest follow, one a month; moved back, a move
     * is undone.
     */
    static async move(id: string, session: Manager, input: { to: string } & Shown): Promise<void> {
        const r = await this.manager(id, session)
        const to = payrollMonthOfKey(input.to)
        if (!to) throw new Error("SALARY_ADVANCE_MOVE_INVALID")
        await assertStepUp(session, "salary_advances.manage")
        await prisma.$transaction(async tx => {
            const { now, last, first, moved, due: from, owed } = await this.hold(tx, id, r.companyId, r.userId, input)
            // Owed since their contract ended, no payroll takes it, so there's no installment to move (§7.5, step 5b).
            if (owed) throw new Error("SALARY_ADVANCE_CHANGED")
            const advance = { taken: now.installmentsPaid, months: now.months, first, moved }
            // Offered now, as the dialog offered it.
            if (!moveMonths(advance, last).some(m => payrollMonthKey(m) === input.to)) throw new Error("SALARY_ADVANCE_CHANGED")
            await tx.salaryAdvance.update({ where: { id }, data: { movedYear: to.year, movedMonth: to.month } })
            await this.tell(tx, r.userId, id, "notice_salary_advance_moved")
            await AuditLogService.log("MOVE_SALARY_ADVANCE_INSTALLMENT", "SALARY_ADVANCE", id, {
                tx, userId: session.user.id,
                details: {
                    companyId: r.companyId, amount: now.amount.toFixed(2), months: now.months, installment: now.installmentsPaid + 1,
                    nextInstallment: { from: payrollMonthKey(from), to: payrollMonthKey(to) },
                },
            })
        })
    }
}
