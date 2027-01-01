import type { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { cashAdvancesInUse } from "@/lib/cash-advances"
import { asRecord } from "@/lib/costs-total"
import { nameInArabic, personName } from "@/lib/names"
import type { RollbackClosed } from "@/lib/rollback"
import { isReviewed } from "@/lib/task-reviewed"
import { AuditLogService } from "./audit-log.service"
import { ExpensePayslipService } from "./expense-payslip.service"
import { leftCompany } from "./rollback-custody"
import { closed, dayOf, detailsOf, itemsOf, latestOf, type Db, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back an expense or a task's cost paid back, by someone or by itself
 * as it was approved (LATER_CHANGES_PLAN.md §7.66): it's due again, and what
 * came from custody goes back to it. One on a payslip comes off it until its
 * payroll is approved; one in a final settlement stays.
 */

const PAYMENT = {
    id: true, companyId: true, userId: true, taskCostId: true, amount: true, spentOn: true, purpose: true, status: true, payWay: true, fromCustody: true,
    finalSettlementId: true, updatedAt: true,
    company: { select: { cashAdvancesAllowed: true, cashAdvancesOn: true } },
    user: { select: { companyId: true, status: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    taskCost: { select: { taskId: true, task: { select: { status: true, paymentStatus: true, ratingDue: true, memberPaymentStatus: true, ratings: { select: { id: true }, take: 1 } } } } },
} as const
type Payment = Prisma.ExpenseGetPayload<{ select: typeof PAYMENT }>
type Way = "CASH" | "CUSTODY" | "PAYSLIP"

const wayOf = (entry: { details?: unknown }): Way | null => {
    const { way } = detailsOf(entry)
    return way === "CASH" || way === "CUSTODY" || way === "PAYSLIP" ? way : null
}

/** Why a payment can't be undone, or null where it can. */
export function paymentClosed(way: Way, payment: Payment): RollbackClosed | null {
    if (payment.finalSettlementId || payment.payWay === "SETTLEMENT") return "SETTLEMENT"
    if (payment.payWay !== way) return "CHANGED"
    if (way === "PAYSLIP") return payment.status === "APPROVED" ? null : "MONTH_PAID"
    const task = payment.taskCost?.task
    if (payment.status !== "PAID") return "CHANGED"
    // Rated once it was paid, the rating goes first: with its task unpaid it couldn't be rolled back (Codex on PR 599).
    if (task?.paymentStatus === "PAID" && task.ratings.length > 0) return "RATED"
    if (way !== "CUSTODY" || Number(payment.fromCustody ?? 0) <= 0) return null
    // Custody goes off only while nobody holds any, so none comes back while it's off (Codex on PR 599).
    return !cashAdvancesInUse(payment.company) ? "CUSTODY_OFF" : leftCompany(payment.user, payment.companyId) ? "LEFT" : null
}

/** What a task goes back to with a cost of it due again: approved, or rejected where that's how it was decided. */
async function decidedAs(db: Db, taskId: string, ratingDue: boolean): Promise<"APPROVED" | "REJECTED"> {
    // Approved, it's rated work: only one that isn't may have been paid rejected.
    if (ratingDue) return "APPROVED"
    const last = await db.auditLog.findFirst({ where: { entityId: taskId, action: "REVIEW_TASK" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { details: true } })
    return last && detailsOf(last).newStatus === "REJECTED" ? "REJECTED" : "APPROVED"
}

/** A paid person's share of a task is due again, and the task with it where that was the last of it. */
export async function shareDueAgain(
    tx: Prisma.TransactionClient, taskId: string,
    task: Pick<Prisma.TaskGetPayload<object>, "status" | "paymentStatus" | "ratingDue" | "memberPaymentStatus">, userId: string,
) {
    const shares = asRecord(task.memberPaymentStatus)
    if (shares[userId] !== "PAID" && task.paymentStatus !== "PAID") return
    await tx.task.update({
        where: { id: taskId },
        data: {
            memberPaymentStatus: { ...shares, [userId]: "PENDING_PAYMENT" } as Prisma.InputJsonObject,
            ...(task.paymentStatus === "PAID" && { paymentStatus: "PENDING_PAYMENT" as const, ...(isReviewed(task.status) && { status: await decidedAs(tx, taskId, task.ratingDue), completedUnratedAt: null }) }),
        },
    })
}

export const PAYMENTS: RollbackKind<Payment> = {
    actions: ["PAY_EXPENSE"],
    offered: entry => !!wayOf(entry),
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest] = await Promise.all([
            db.expense.findMany({ where: { id: { in: ids } }, select: PAYMENT }),
            latestOf(db, ids, ["PAY_EXPENSE"]),
        ])
        const byId = new Map(rows.map(e => [e.id, e]))
        return entry => {
            const row = byId.get(entry.entityId), way = wayOf(entry)
            if (!row || !way) return closed("GONE")
            return {
                row, why: latest.get(row.id) === entry.id ? paymentClosed(way, row) : "CHANGED",
                item: {
                    seenAt: row.updatedAt.toISOString(), will: way === "PAYSLIP" ? "PAY_EXPENSE_PAYSLIP" : row.taskCostId ? "PAY_TASK_COST" : "PAY_EXPENSE",
                    purpose: row.purpose, amount: row.amount.toFixed(2), date: dayOf(row.spentOn), name: personName(row.user, "en"), nameAr: nameInArabic(row.user),
                },
            }
        }
    },
    // As paying takes them: payroll's and settlements', then the task, then whose custody it is.
    lock: async (tx, _entry, row) => {
        await ExpensePayslipService.lock(tx, row.companyId)
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${row.companyId} FOR KEY SHARE`
        if (row.taskCost) await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${row.taskCost.taskId} FOR NO KEY UPDATE`
        const { holdCustody } = await import("./cash-advance.service")
        await holdCustody(tx, { companyId: row.companyId, parts: [], people: [row.userId] })
    },
    async undo(entry, row, { by, reason, name }) {
        const { tx } = by, paid = row.status === "PAID", taskId = row.taskCost?.taskId ?? null, fromCustody = paid ? Number(row.fromCustody ?? 0) : 0
        if (fromCustody > 0) {
            const { todayIn } = await import("./cash-advance.service")
            await tx.cashAdvanceEntry.create({
                data: {
                    companyId: row.companyId, userId: row.userId, kind: "SPENT", amount: fromCustody, date: new Date(`${await todayIn(row.companyId, tx)}T00:00:00Z`), note: reason,
                    ...(taskId ? { taskId } : { expenseId: row.id }), recordedById: by.superAdminId, recordedByName: name || null,
                },
            })
        }
        const asRead = { id: row.id, status: row.status, updatedAt: row.updatedAt }
        if (taskId && row.taskCost) {
            // A task's cost has a payment only once it's paid. What custody spent on it still names the task.
            await tx.cashAdvanceEntry.updateMany({ where: { expenseId: row.id }, data: { taskId } })
            const { count } = await tx.expense.deleteMany({ where: asRead })
            if (count === 0) throw new Error("ROLLBACK_CHANGED")
            if (paid) await shareDueAgain(tx, taskId, row.taskCost.task, row.userId)
            // Off a payslip, nothing of the task's own changed to say so.
            await tx.$queryRaw`SELECT live_company_signal('costs', ARRAY[${row.companyId}]::text[])::text`
        } else {
            const { count } = await tx.expense.updateMany({
                where: asRead,
                data: { status: "APPROVED", payWay: null, paidAt: null, paidById: null, fromCustody: null, payslipYear: null, payslipMonth: null },
            })
            if (count === 0) throw new Error("ROLLBACK_CHANGED")
        }
        await AuditLogService.log("ROLL_BACK", "EXPENSE", row.id, {
            ...by, ...changesOf({ status: row.status, way: row.payWay }, { status: "APPROVED", way: null }),
            details: {
                companyId: row.companyId, forUserId: row.userId, amount: row.amount.toFixed(2), ...(fromCustody > 0 && { fromCustody: fromCustody.toFixed(2) }),
                ...(taskId && { taskId, costId: row.taskCostId }), rolledBack: entry.action, reason,
            },
        })
        // Added to a payslip, they weren't told; paid back, they were.
        if (!paid) return
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notifyMany([row.userId], "EXPENSE_RESULT", { key: "notice_expense_payment_rolled_back" }, row.id, tx)
    },
}
