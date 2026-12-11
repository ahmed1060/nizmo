import { prisma } from "@/lib/prisma"
import { createHash } from "node:crypto"
import { toMinor } from "@/lib/payroll"
import type { Prisma } from "@prisma/client"
import { ExpensePayslipService } from "./expense-payslip.service"
import { AuditLogService } from "./audit-log.service"
import { updateReimbursedTaskShares } from "./task-cost-payment-state"
import type { Mover } from "./cash-advance.service"

export class ExpenseSettlementService {
    static async current(companyId: string, userId: string, db: Prisma.TransactionClient = prisma) {
        const rows = await db.expense.findMany({
            where: { companyId, userId, status: { in: ["WAITING", "APPROVED"] }, paidAt: null, finalSettlementId: null },
            orderBy: { id: "asc" },
            select: { id: true, amount: true, status: true },
        })
        const approved = rows.filter(row => row.status === "APPROVED")
            .map(row => ({ id: row.id, amountMinor: toMinor(row.amount.toString()) }))
        return {
            waiting: rows.length - approved.length,
            approved,
            amountMinor: approved.reduce((sum, row) => sum + row.amountMinor, 0),
            snapshot: approved.length ? createHash("sha256").update(JSON.stringify(approved)).digest("hex") : "",
        }
    }

    static async hold(tx: Prisma.TransactionClient, companyId: string, userId: string) {
        // The same lock as submitting, cash payments, and payroll approval.
        await ExpensePayslipService.lock(tx, companyId)
        // Decisions and withdrawals take the claim's row. Read again after they finish.
        await tx.$queryRaw`SELECT id FROM "Expense" WHERE "companyId" = ${companyId} AND "userId" = ${userId}
            AND status IN ('WAITING', 'APPROVED') AND "paidAt" IS NULL AND "finalSettlementId" IS NULL ORDER BY id FOR UPDATE`
        return this.current(companyId, userId, tx)
    }

    static async reserve(tx: Prisma.TransactionClient, ids: string[], settlement: { id: string; companyId: string; userId: string },
        actor: { userId: string | null; superAdminId: string | null }) {
        if (!ids.length) return
        const reserved = await tx.expense.updateManyAndReturn({
            where: {
                id: { in: ids }, companyId: settlement.companyId, userId: settlement.userId,
                status: "APPROVED", paidAt: null, finalSettlementId: null,
            },
            data: { payWay: "SETTLEMENT", finalSettlementId: settlement.id, payslipYear: null, payslipMonth: null, paidById: null },
            select: { id: true, amount: true },
        })
        if (reserved.length !== ids.length) throw new Error("SETTLEMENT_EXPENSES_CHANGED")
        for (const expense of reserved) {
            await AuditLogService.log("PAY_EXPENSE", "EXPENSE", expense.id, {
                tx, ...actor,
                details: {
                    companyId: settlement.companyId, forUserId: settlement.userId, amount: expense.amount.toFixed(2),
                    way: "SETTLEMENT", settlementId: settlement.id,
                },
            })
        }
    }

    static async markPaid(tx: Prisma.TransactionClient, companyId: string, runId: string, paidAt: Date, paidById: string | null, payer: Mover) {
        const paid = await tx.expense.updateManyAndReturn({
            where: { companyId, status: "APPROVED", payWay: "SETTLEMENT", paidAt: null, finalSettlement: { payrollRunId: runId, status: "PAID" } },
            data: { status: "PAID", paidAt, paidById },
            select: { id: true, userId: true, taskCost: { select: { taskId: true } } },
        })
        if (!paid.length) return
        // A task cost the settlement paid back closes its share, as a payslip's does (Codex on PR 524).
        await updateReimbursedTaskShares(tx, paid.flatMap(e => e.taskCost ? [{ taskId: e.taskCost.taskId, userId: e.userId }] : []), payer)
        const { NotificationService } = await import("./notification.service")
        for (const { id, userId } of paid) {
            await NotificationService.notifyMany([userId], "EXPENSE_RESULT", { key: "notice_expense_paid" }, id, tx)
        }
    }
}
