import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { changesOf } from "@/lib/audit-changes"
import { nameInArabic, personName } from "@/lib/names"
import { isRollbackAction, rollbackReasonOf, type RollbackAction, type RollbackClosed, type RollbackItem, type RollbackState } from "@/lib/rollback"
import { assertFreshCode, type CodeAsker } from "@/lib/fresh-code"
import { AuditLogService } from "./audit-log.service"
import { lockExpenseClient } from "./client-expense.service"
import { ExpensePayslipService } from "./expense-payslip.service"

/**
 * Rolling back an act from its own entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66): the Super Admin's alone, with a written
 * reason and a code entered for it. The item is read again under its locks,
 * and put back whole or not at all: refused where it isn't as the act left
 * it, or isn't as the dialog showed it. The rollback has an entry of its own,
 * linked to the one it undid, so none is undone twice.
 */

type Db = Prisma.TransactionClient | typeof prisma
type Entry = { id: string; action: string; entityId: string }
type Session = { user: CodeAsker & { role?: string | null } }

const DECISIONS = ["APPROVE_EXPENSE", "REJECT_EXPENSE"]
const EXPENSE = {
    id: true, companyId: true, userId: true, addedById: true, status: true, amount: true, spentOn: true, purpose: true, rejectionReason: true,
    payWay: true, finalSettlementId: true, updatedAt: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const
const CLIENT_EXPENSE = {
    id: true, companyId: true, clientId: true, amount: true, fee: true, spentOn: true, purpose: true, approvedAt: true, issuedAt: true, issuedStatementId: true,
    updatedAt: true, client: { select: { name: true, nameAr: true } },
} as const
type Expense = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE }>
type ClientExpense = Prisma.ClientExpenseGetPayload<{ select: typeof CLIENT_EXPENSE }>

/** Why an expense's decision can't be undone, or null where it can. */
export function expenseClosed(action: "APPROVE_EXPENSE" | "REJECT_EXPENSE", expense: Pick<Expense, "status" | "payWay" | "finalSettlementId"> | undefined): RollbackClosed | null {
    if (!expense) return "GONE"
    if (action === "REJECT_EXPENSE") return expense.status === "REJECTED" ? null : "CHANGED"
    if (expense.finalSettlementId || expense.payWay === "SETTLEMENT") return "SETTLEMENT"
    if (expense.status === "PAID") return "PAID"
    if (expense.status !== "APPROVED") return "CHANGED"
    return expense.payWay ? "PAYSLIP" : null
}

/** Why a client expense's approval can't be undone, or null where it can. */
export function clientExpenseClosed(expense: Pick<ClientExpense, "approvedAt" | "issuedAt" | "issuedStatementId"> | undefined): RollbackClosed | null {
    if (!expense) return "GONE"
    if (expense.issuedAt || expense.issuedStatementId) return "ISSUED"
    return expense.approvedAt ? null : "CHANGED"
}

const day = (at: Date) => at.toISOString().slice(0, 10)

/** The items these entries are on, and each entry's standing, but for whether it was rolled back already. */
async function read(db: Db, entries: Entry[]) {
    const idsOf = (...actions: RollbackAction[]) => [...new Set(entries.filter(e => (actions as string[]).includes(e.action)).map(e => e.entityId))]
    const expenseIds = idsOf("APPROVE_EXPENSE", "REJECT_EXPENSE"), clientExpenseIds = idsOf("APPROVE_CLIENT_EXPENSE")
    const [expenses, clientExpenses, decided] = await Promise.all([
        expenseIds.length ? db.expense.findMany({ where: { id: { in: expenseIds }, taskCostId: null }, select: EXPENSE }) : [],
        clientExpenseIds.length ? db.clientExpense.findMany({ where: { id: { in: clientExpenseIds } }, select: CLIENT_EXPENSE }) : [],
        // Every decision on them, oldest first: only an item's latest can be undone.
        db.auditLog.findMany({
            where: { entityId: { in: [...expenseIds, ...clientExpenseIds] }, action: { in: [...DECISIONS, "APPROVE_CLIENT_EXPENSE"] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, entityId: true },
        }),
    ])
    const expense = new Map(expenses.map(e => [e.id, e])), clientExpense = new Map(clientExpenses.map(e => [e.id, e]))
    const latest = new Map(decided.map(e => [e.entityId, e.id]))
    const closed = (entry: Entry): RollbackClosed | null => {
        const why = entry.action === "APPROVE_CLIENT_EXPENSE" ? clientExpenseClosed(clientExpense.get(entry.entityId))
            : expenseClosed(entry.action as "APPROVE_EXPENSE" | "REJECT_EXPENSE", expense.get(entry.entityId))
        return why ?? (latest.get(entry.entityId) === entry.id ? null : "CHANGED")
    }
    return { expense, clientExpense, closed }
}

/** An item as the dialog names it. */
function shown(entry: Entry, items: Awaited<ReturnType<typeof read>>): RollbackItem | null {
    const expense = items.expense.get(entry.entityId), clientExpense = items.clientExpense.get(entry.entityId)
    if (expense) return {
        seenAt: expense.updatedAt.toISOString(), purpose: expense.purpose, amount: expense.amount.toFixed(2), date: day(expense.spentOn),
        name: personName(expense.user, "en"), nameAr: nameInArabic(expense.user),
    }
    if (clientExpense) return {
        seenAt: clientExpense.updatedAt.toISOString(), purpose: clientExpense.purpose, amount: clientExpense.amount.plus(clientExpense.fee).toFixed(2), date: day(clientExpense.spentOn),
        name: clientExpense.client.name, nameAr: clientExpense.client.nameAr,
    }
    return null
}

function assertSuperAdmin(session: Session) {
    if (session.user.role !== "SUPER_ADMIN") throw new Error("FORBIDDEN")
}

export class RollbackService {
    /** Each of these entries' rollback, for the list: none for an act that has none. */
    static async statesOf(entries: Entry[]): Promise<Map<string, RollbackState>> {
        const those = entries.filter(e => isRollbackAction(e.action))
        if (those.length === 0) return new Map()
        const [items, undone] = await Promise.all([
            read(prisma, those),
            prisma.auditLog.findMany({
                where: { rollbackOfId: { in: those.map(e => e.id) } },
                select: { rollbackOfId: true, createdAt: true, superAdmin: { select: { firstName: true, lastName: true } } },
            }),
        ])
        const done = new Map(undone.map(e => [e.rollbackOfId, e]))
        return new Map(those.map((entry): [string, RollbackState] => {
            const by = done.get(entry.id)
            if (by) return [entry.id, { state: "done", at: by.createdAt.toISOString(), by: by.superAdmin ? `${by.superAdmin.firstName} ${by.superAdmin.lastName}`.trim() : null }]
            const why = items.closed(entry)
            return [entry.id, why ? { state: "closed", why } : { state: "open" }]
        }))
    }

    /** What rolling this entry back is about, as the dialog opens. Refused as the rollback itself would be. */
    static async preview(session: Session, id: string): Promise<RollbackItem> {
        assertSuperAdmin(session)
        const { entry, items } = await this.open(prisma, id)
        return shown(entry, items)!
    }

    /** The entry and its item, where it can be rolled back; else refused with why. */
    private static async open(db: Db, id: string) {
        const entry = await db.auditLog.findUnique({ where: { id }, select: { id: true, action: true, entityId: true } })
        if (!entry) throw new Error("ROLLBACK_ENTRY_NOT_FOUND")
        if (!isRollbackAction(entry.action)) throw new Error("ROLLBACK_NOT_OFFERED")
        if (await db.auditLog.findUnique({ where: { rollbackOfId: id }, select: { id: true } })) throw new Error("ROLLBACK_ALREADY")
        const items = await read(db, [entry])
        const why = items.closed(entry)
        if (why) throw new Error(`ROLLBACK_${why}`)
        return { entry, items }
    }

    /**
     * Rolls it back: a decision on an expense, or an expense's approval for a
     * client, goes back to waiting for approval, as before it was decided.
     * The reason first, so a missing one doesn't use the code up.
     */
    static async rollBack(session: Session, id: string, input: { reason: unknown; code: unknown; seenAt: unknown }): Promise<void> {
        assertSuperAdmin(session)
        const reason = rollbackReasonOf(input.reason)
        if (!reason) throw new Error("ROLLBACK_REASON_NEEDED")
        const { entry, items } = await this.open(prisma, id)
        await assertFreshCode(session.user, input.code)

        await prisma.$transaction(async tx => {
            // What else writes these waits: payroll and settlements for an expense, statements and corrections for a client's.
            const held = items.expense.get(entry.entityId), forClient = items.clientExpense.get(entry.entityId)
            if (held) await ExpensePayslipService.lock(tx, held.companyId)
            if (forClient) await lockExpenseClient(tx, forClient.clientId)
            const now = await this.open(tx, id)
            if (shown(now.entry, now.items)?.seenAt !== input.seenAt) throw new Error("ROLLBACK_CHANGED")
            const expense = now.items.expense.get(entry.entityId), clientExpense = now.items.clientExpense.get(entry.entityId)
            const by = { tx, superAdminId: session.user.id, rollbackOfId: id }

            if (expense) {
                const { count } = await tx.expense.updateMany({
                    where: { id: expense.id, status: expense.status, updatedAt: expense.updatedAt },
                    data: { status: "WAITING", decidedAt: null, decidedById: null, rejectionReason: null, automaticPaymentFailure: null },
                })
                if (count === 0) throw new Error("ROLLBACK_CHANGED")
                await AuditLogService.log("ROLL_BACK", "EXPENSE", expense.id, {
                    ...by, ...changesOf({ status: expense.status, rejectionReason: expense.rejectionReason }, { status: "WAITING", rejectionReason: null }),
                    details: { companyId: expense.companyId, forUserId: expense.userId, amount: expense.amount.toFixed(2), rolledBack: entry.action, reason },
                })
                // Whoever was told of the decision: whose it is and, rejected, whoever added it for them.
                const { NotificationService } = await import("./notification.service")
                const told = new Set([expense.userId, ...(expense.status === "REJECTED" && expense.addedById ? [expense.addedById] : [])])
                await NotificationService.notifyMany([...told], "EXPENSE_RESULT", { key: "notice_expense_rolled_back" }, expense.id, tx)
            } else if (clientExpense) {
                const { count } = await tx.clientExpense.updateMany({
                    where: { id: clientExpense.id, approvedAt: clientExpense.approvedAt, issuedAt: null, updatedAt: clientExpense.updatedAt },
                    data: { approvedAt: null },
                })
                if (count === 0) throw new Error("ROLLBACK_CHANGED")
                await AuditLogService.log("ROLL_BACK", "CLIENT_EXPENSE", clientExpense.id, {
                    ...by, ...changesOf({ status: "APPROVED" }, { status: "WAITING" }),
                    details: { companyId: clientExpense.companyId, clientId: clientExpense.clientId, amount: clientExpense.amount.toFixed(2), fee: clientExpense.fee.toFixed(2), rolledBack: entry.action, reason },
                })
            }
        }, { timeout: 120_000 }).catch((e: { code?: string }) => {
            // Two at once: the second's entry is refused (rollbackOfId is unique), and its change with it.
            throw e?.code === "P2002" ? new Error("ROLLBACK_ALREADY") : e
        })
    }
}
