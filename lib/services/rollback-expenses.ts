import type { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { nameInArabic, personName } from "@/lib/names"
import type { RollbackClosed } from "@/lib/rollback"
import { AuditLogService } from "./audit-log.service"
import { lockExpenseClient } from "./client-expense.service"
import { ExpensePayslipService } from "./expense-payslip.service"
import { closed, dayOf, itemsOf, latestOf, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back the decision on an expense, or a client expense's approval or
 * collection (LATER_CHANGES_PLAN.md §7.66).
 */

const EXPENSE = {
    id: true, companyId: true, userId: true, addedById: true, status: true, amount: true, spentOn: true, purpose: true, rejectionReason: true,
    payWay: true, finalSettlementId: true, updatedAt: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const
const CLIENT_EXPENSE = {
    id: true, companyId: true, clientId: true, amount: true, fee: true, spentOn: true, purpose: true, approvedAt: true, issuedAt: true, issuedStatementId: true,
    collectedAt: true, updatedAt: true, client: { select: { name: true, nameAr: true } },
} as const
type Expense = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE }>
type ClientExpense = Prisma.ClientExpenseGetPayload<{ select: typeof CLIENT_EXPENSE }>
type Decision = "APPROVE_EXPENSE" | "REJECT_EXPENSE"

/** Why an expense's decision can't be undone, or null where it can. */
export function expenseClosed(action: Decision, expense: Pick<Expense, "status" | "payWay" | "finalSettlementId">): RollbackClosed | null {
    if (action === "REJECT_EXPENSE") return expense.status === "REJECTED" ? null : "CHANGED"
    if (expense.finalSettlementId || expense.payWay === "SETTLEMENT") return "SETTLEMENT"
    if (expense.status === "PAID") return expense.payWay === "PAYSLIP" ? "MONTH_PAID" : "PAID"
    if (expense.status !== "APPROVED") return "CHANGED"
    return expense.payWay ? "PAYSLIP" : null
}

/** Why a client expense's approval, or its collection, can't be undone, or null where it can. */
export function clientExpenseClosed(action: "APPROVE_CLIENT_EXPENSE" | "COLLECT_CLIENT_EXPENSE", expense: Pick<ClientExpense, "approvedAt" | "issuedAt" | "issuedStatementId" | "collectedAt">): RollbackClosed | null {
    if (action === "COLLECT_CLIENT_EXPENSE") return expense.collectedAt ? null : "CHANGED"
    if (expense.issuedAt || expense.issuedStatementId) return "ISSUED"
    return expense.approvedAt ? null : "CHANGED"
}

/** A decision on an expense goes back to waiting for approval, as before it was decided. */
export const EXPENSES: RollbackKind<Expense> = {
    actions: ["APPROVE_EXPENSE", "REJECT_EXPENSE"],
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest] = await Promise.all([
            db.expense.findMany({ where: { id: { in: ids }, taskCostId: null }, select: EXPENSE }),
            latestOf(db, ids, ["APPROVE_EXPENSE", "REJECT_EXPENSE"]),
        ])
        const byId = new Map(rows.map(e => [e.id, e]))
        return entry => {
            const row = byId.get(entry.entityId), action = entry.action as Decision
            if (!row) return closed("GONE")
            return {
                row, why: expenseClosed(action, row) ?? (latest.get(row.id) === entry.id ? null : "CHANGED"),
                item: {
                    seenAt: row.updatedAt.toISOString(), will: action, purpose: row.purpose, amount: row.amount.toFixed(2), date: dayOf(row.spentOn),
                    name: personName(row.user, "en"), nameAr: nameInArabic(row.user),
                },
            }
        }
    },
    // Payroll and settlements take the same one.
    lock: (tx, _entry, row) => ExpensePayslipService.lock(tx, row.companyId),
    async undo(entry, row, { by, reason }) {
        const { count } = await by.tx.expense.updateMany({
            where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
            data: { status: "WAITING", decidedAt: null, decidedById: null, rejectionReason: null, automaticPaymentFailure: null },
        })
        if (count === 0) throw new Error("ROLLBACK_CHANGED")
        await AuditLogService.log("ROLL_BACK", "EXPENSE", row.id, {
            ...by, ...changesOf({ status: row.status, rejectionReason: row.rejectionReason }, { status: "WAITING", rejectionReason: null }),
            details: { companyId: row.companyId, forUserId: row.userId, amount: row.amount.toFixed(2), rolledBack: entry.action, reason },
        })
        // Whoever was told of the decision: whose it is and, rejected, whoever added it for them.
        const { NotificationService } = await import("./notification.service")
        const told = new Set([row.userId, ...(row.status === "REJECTED" && row.addedById ? [row.addedById] : [])])
        await NotificationService.notifyMany([...told], "EXPENSE_RESULT", { key: "notice_expense_rolled_back" }, row.id, by.tx)
    },
}

/** A client expense's approval goes back to waiting for it, and one collected is due again. */
export const CLIENT_EXPENSES: RollbackKind<ClientExpense> = {
    actions: ["APPROVE_CLIENT_EXPENSE", "COLLECT_CLIENT_EXPENSE"],
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, approved, collected] = await Promise.all([
            db.clientExpense.findMany({ where: { id: { in: ids } }, select: CLIENT_EXPENSE }),
            latestOf(db, itemsOf(entries, "APPROVE_CLIENT_EXPENSE"), ["APPROVE_CLIENT_EXPENSE"]),
            latestOf(db, itemsOf(entries, "COLLECT_CLIENT_EXPENSE"), ["COLLECT_CLIENT_EXPENSE"]),
        ])
        const byId = new Map(rows.map(e => [e.id, e]))
        return entry => {
            const row = byId.get(entry.entityId), action = entry.action as "APPROVE_CLIENT_EXPENSE" | "COLLECT_CLIENT_EXPENSE"
            if (!row) return closed("GONE")
            const latest = action === "COLLECT_CLIENT_EXPENSE" ? collected : approved
            return {
                row, why: clientExpenseClosed(action, row) ?? (latest.get(row.id) === entry.id ? null : "CHANGED"),
                item: {
                    seenAt: row.updatedAt.toISOString(), will: action, purpose: row.purpose, amount: row.amount.plus(row.fee).toFixed(2), date: dayOf(row.spentOn),
                    name: row.client.name, nameAr: row.client.nameAr,
                },
            }
        }
    },
    // Statements, corrections and collecting take the same one.
    lock: async (tx, _entry, row) => { await lockExpenseClient(tx, row.clientId) },
    async undo(entry, row, { by, reason }) {
        const collection = entry.action === "COLLECT_CLIENT_EXPENSE"
        const { count } = await by.tx.clientExpense.updateMany({
            where: { id: row.id, updatedAt: row.updatedAt, ...(collection ? { collectedAt: row.collectedAt } : { approvedAt: row.approvedAt, issuedAt: null }) },
            data: collection ? { collectedAt: null } : { approvedAt: null },
        })
        if (count === 0) throw new Error("ROLLBACK_CHANGED")
        await AuditLogService.log("ROLL_BACK", "CLIENT_EXPENSE", row.id, {
            ...by, ...(collection ? changesOf({ collectedAt: row.collectedAt }, { collectedAt: null }) : changesOf({ status: "APPROVED" }, { status: "WAITING" })),
            details: { companyId: row.companyId, clientId: row.clientId, amount: row.amount.toFixed(2), fee: row.fee.toFixed(2), rolledBack: entry.action, reason },
        })
    },
}
