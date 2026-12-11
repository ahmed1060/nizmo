import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { toMinor } from "@/lib/payroll"
import type { Mover } from "./cash-advance.service"
import { updateReimbursedTaskShares } from "./task-cost-payment-state"
import { EXPENSE_SOURCE, type ExpensesRepaid } from "@/lib/expense-payslip"

/**
 * Expenses paid back on the next payslip (LATER_CHANGES_PLAN.md §7.25,
 * 25b-2), as a month's payroll does it: which a month takes, the ones an
 * approved month paid, and marking those paid when it's approved.
 */

type Db = Prisma.TransactionClient | typeof prisma

/** Kept for this month or one before, by year and month. */
const upTo = (year: number, month: number): Prisma.ExpenseWhereInput => ({
    OR: [{ payslipYear: { lt: year } }, { payslipYear: year, payslipMonth: { lte: month } }],
})

export class ExpensePayslipService {
    /**
     * What a month's payroll pays each person back, by person: every expense
     * of theirs added to a payslip and not paid yet, kept for this month or
     * one before, the oldest first. Read through the caller's transaction
     * where it has one: approval's, holding them.
     */
    static async dueIn(companyId: string, year: number, month: number, db: Db = prisma): Promise<Map<string, ExpensesRepaid>> {
        const rows = await db.expense.findMany({
            where: { companyId, status: "APPROVED", payWay: "PAYSLIP", paidAt: null, ...upTo(year, month) },
            orderBy: [{ payslipYear: "asc" }, { payslipMonth: "asc" }, { id: "asc" }],
            select: { id: true, userId: true, amount: true },
        })
        const out = new Map<string, ExpensesRepaid>()
        for (const r of rows) {
            const was = out.get(r.userId) ?? { amountMinor: 0, ids: [] }
            out.set(r.userId, { amountMinor: was.amountMinor + toMinor(r.amount.toString()), ids: [...was.ids, r.id] })
        }
        return out
    }

    /**
     * What an approved month paid each person back, as its payslips keep it:
     * the Payroll page works an approved month out again, and the expenses it
     * paid are marked paid since.
     */
    static async keptIn(runId: string, db: Db = prisma): Promise<Map<string, ExpensesRepaid>> {
        const lines = await db.payslipLine.findMany({
            where: { source: EXPENSE_SOURCE, payslip: { payrollRunId: runId } },
            select: { amount: true, payslip: { select: { userId: true } } },
        })
        const out = new Map<string, ExpensesRepaid>()
        for (const line of lines) {
            const was = out.get(line.payslip.userId) ?? { amountMinor: 0, ids: [] }
            out.set(line.payslip.userId, { amountMinor: was.amountMinor + toMinor(line.amount.toString()), ids: was.ids })
        }
        return out
    }

    /**
     * The company's lock for payslips and expenses, taken by approving payroll
     * and by Add to the payslip, so one waits for the other: one added just
     * as its month is approved then reads that month approved and goes to the
     * next, never to a month approved without it (Codex on PR 465).
     */
    static async lock(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`expense-payslip:${companyId}`}))::text`
    }

    /**
     * Holds the company's expenses waiting for a payslip, for an approval's
     * transaction, before it works the month out: Pay back adding one, or
     * another month approved meanwhile, waits, so what's paid is what's marked.
     */
    static async hold(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
        await this.lock(tx, companyId)
        await tx.$queryRaw`SELECT id FROM "Expense" WHERE "companyId" = ${companyId} AND "payWay" = 'PAYSLIP' AND "paidAt" IS NULL ORDER BY id FOR UPDATE`
    }

    /**
     * Marks paid the expenses an approved month paid back: those it took for
     * each person whose payslip has the line, none of someone left out. Each
     * must still be waiting for it: one that isn't undoes the approval, as it
     * would be paid twice. Each keeps the month that paid it, one a month
     * before passed on included, so the list names that payslip. Whose it
     * is is told.
     */
    static async markPaid(
        tx: Prisma.TransactionClient,
        due: Map<string, ExpensesRepaid>,
        payslips: { userId: string; excluded: boolean; lines: { source: string }[] }[],
        paidAt: Date,
        paidIn: { year: number; month: number },
        approvedBy: Mover,
    ): Promise<number> {
        let paid = 0
        const told: { userId: string; id: string }[] = []
        const reimbursements: { taskId: string; userId: string }[] = []
        for (const payslip of payslips) {
            if (payslip.excluded || !payslip.lines.some(l => l.source === EXPENSE_SOURCE)) continue
            const ids = due.get(payslip.userId)?.ids ?? []
            if (ids.length === 0) continue
            const { count } = await tx.expense.updateMany({
                where: { id: { in: ids }, userId: payslip.userId, status: "APPROVED", payWay: "PAYSLIP", paidAt: null },
                data: { status: "PAID", paidAt, payslipYear: paidIn.year, payslipMonth: paidIn.month },
            })
            if (count !== ids.length) throw new Error("EXPENSE_PAYSLIP_CHANGED")
            const linked = await tx.expense.findMany({
                where: { id: { in: ids }, taskCostId: { not: null } },
                select: { userId: true, taskCost: { select: { taskId: true } } },
            })
            for (const entry of linked) {
                if (entry.taskCost) reimbursements.push({ taskId: entry.taskCost.taskId, userId: entry.userId })
            }
            paid += count
            for (const id of ids) told.push({ userId: payslip.userId, id })
        }
        await updateReimbursedTaskShares(tx, reimbursements, approvedBy)
        if (told.length > 0) {
            const { NotificationService } = await import("./notification.service")
            for (const { userId, id } of told) await NotificationService.notifyMany([userId], "EXPENSE_RESULT", { key: "notice_expense_paid" }, id, tx)
        }
        return paid
    }
}
