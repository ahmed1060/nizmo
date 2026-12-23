import { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { cents } from "@/lib/task-costs"
import { nameInArabic, personName } from "@/lib/names"
import { monthKeyOf } from "@/lib/payroll-period"
import type { Statement } from "@/lib/client-statement"
import { lockMonths } from "./attendance-lock"
import { AuditLogService } from "./audit-log.service"
import { lockExpenseClient } from "./client-expense.service"
import { statementIssueOrder } from "./client-statement.service"
import { closed, dayOf, detailsOf, itemsOf, latestOf, type Entry, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back charges marked collected, a client's statement issued or
 * approved, and a bonus or a deduction (LATER_CHANGES_PLAN.md §7.66): each as
 * its own page undoes it.
 */

const CHARGE = { id: true, taskId: true, amount: true, serviceFee: true, collectedAt: true, collectedById: true, task: { select: { clientId: true } } } as const
type Charge = Prisma.TaskCostGetPayload<{ select: typeof CHARGE }>
type Collection = { client: { id: string; companyId: string }; charges: Charge[]; collectedAt: Date }

const collectedIds = (entry: Pick<Entry, "details">): string[] => {
    const ids = detailsOf(entry).costIds
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []
}

/** Charges collected together are due again together: all of them, or none where one has been marked uncollected since. */
export const CHARGES: RollbackKind<Collection> = {
    actions: ["COLLECT_CHARGES"],
    offered: entry => collectedIds(entry).length > 0,
    async read(db, entries) {
        const clientIds = itemsOf(entries)
        const [clients, charges, collections] = await Promise.all([
            db.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, companyId: true, name: true, nameAr: true } }),
            db.taskCost.findMany({ where: { id: { in: [...new Set(entries.flatMap(collectedIds))] } }, select: CHARGE }),
            db.auditLog.findMany({ where: { entityId: { in: clientIds }, action: "COLLECT_CHARGES" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, details: true } }),
        ])
        const clientOf = new Map(clients.map(c => [c.id, c])), chargeOf = new Map(charges.map(c => [c.id, c]))
        // The latest collection each was in: one marked uncollected and collected again is a later one's.
        const latest = new Map(collections.flatMap(e => collectedIds(e).map(id => [id, e.id] as const)))
        return entry => {
            const client = clientOf.get(entry.entityId), ids = collectedIds(entry)
            const rows = ids.flatMap(id => chargeOf.get(id) ?? [])
            if (!client || rows.length === 0) return closed("GONE")
            const at = rows[0].collectedAt
            // Marked uncollected, moved with its task and collected for another client, it's that client's (Codex on PR 598).
            if (!at || rows.length !== ids.length || !rows.every(c => c.task.clientId === client.id && c.collectedAt?.getTime() === at.getTime() && latest.get(c.id) === entry.id)) return closed("CHANGED")
            return {
                why: null, row: { client, charges: rows, collectedAt: at },
                item: {
                    seenAt: at.toISOString(), will: "COLLECT_CHARGES", charges: rows.length,
                    amount: cents(rows.reduce((sum, c) => sum + Number(c.amount) + Number(c.serviceFee), 0)).toFixed(2),
                    name: client.name, nameAr: client.nameAr,
                },
            }
        }
    },
    // Their tasks, in one order, then the charges, as collecting holds them.
    async lock(tx, _entry, { charges }) {
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id IN (${Prisma.join([...new Set(charges.map(c => c.taskId))].sort())}) ORDER BY id FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "TaskCost" WHERE id IN (${Prisma.join(charges.map(c => c.id).sort())}) ORDER BY id FOR UPDATE`
    },
    async undo(entry, { client, charges, collectedAt }, { by, reason }) {
        const costIds = charges.map(c => c.id)
        const { count } = await by.tx.taskCost.updateMany({ where: { id: { in: costIds }, collectedAt }, data: { collectedAt: null, collectedById: null } })
        if (count !== costIds.length) throw new Error("ROLLBACK_CHANGED")
        const amount = cents(charges.reduce((sum, c) => sum + Number(c.amount) + Number(c.serviceFee), 0))
        await AuditLogService.log("ROLL_BACK", "CLIENT", client.id, {
            ...by, ...changesOf({ collectedAt }, { collectedAt: null }),
            details: { companyId: client.companyId, count, amount, costIds, rolledBack: entry.action, reason },
        })
    },
}

const COPY = { id: true, clientId: true, approvedAt: true, statement: true, client: { select: { companyId: true, name: true, nameAr: true } } } as const
type Copy = Prisma.IssuedClientStatementGetPayload<{ select: typeof COPY }>

/**
 * A statement's approval goes back to waiting for one, and the client no longer
 * sees it. One issued is deleted, and its expenses can go on another: only the
 * client's latest, not approved, with nothing on it collected.
 */
export const STATEMENTS: RollbackKind<Copy> = {
    actions: ["ISSUE_CLIENT_STATEMENT", "APPROVE_CLIENT_STATEMENT"],
    async read(db, entries) {
        const ids = itemsOf(entries), issued = itemsOf(entries, "ISSUE_CLIENT_STATEMENT")
        const [copies, approvals, collected] = await Promise.all([
            db.issuedClientStatement.findMany({ where: { id: { in: ids } }, select: COPY }),
            latestOf(db, itemsOf(entries, "APPROVE_CLIENT_STATEMENT"), ["APPROVE_CLIENT_STATEMENT"]),
            issued.length ? db.clientExpense.findMany({ where: { issuedStatementId: { in: issued }, collectedAt: { not: null } }, distinct: ["issuedStatementId"], select: { issuedStatementId: true } }) : [],
        ])
        const clientIds = [...new Set(copies.filter(c => issued.includes(c.id)).map(c => c.clientId))]
        const last = clientIds.length ? await db.issuedClientStatement.findMany({ where: { clientId: { in: clientIds } }, orderBy: [...statementIssueOrder], distinct: ["clientId"], select: { id: true } }) : []
        const lastIds = new Set(last.map(c => c.id)), collectedOn = new Set(collected.map(e => e.issuedStatementId))
        const byId = new Map(copies.map(c => [c.id, c]))
        return entry => {
            const row = byId.get(entry.entityId)
            if (!row) return closed("GONE")
            const { period } = row.statement as unknown as Statement
            const why = entry.action === "APPROVE_CLIENT_STATEMENT" ? (row.approvedAt && approvals.get(row.id) === entry.id ? null : "CHANGED")
                : row.approvedAt ? "STATEMENT_APPROVED" : !lastIds.has(row.id) ? "STATEMENT_LATER" : collectedOn.has(row.id) ? "STATEMENT_COLLECTED" : null
            return {
                row, why,
                item: {
                    seenAt: `${row.id}:${row.approvedAt?.toISOString() ?? ""}`, will: entry.action as "ISSUE_CLIENT_STATEMENT" | "APPROVE_CLIENT_STATEMENT",
                    date: period.from, dateTo: period.to, name: row.client.name, nameAr: row.client.nameAr,
                },
            }
        }
    },
    // Issuing, deciding and collecting take the same one.
    lock: async (tx, _entry, row) => { await lockExpenseClient(tx, row.clientId) },
    async undo(entry, row, { by, reason }) {
        const { deleteStatement, unapproveStatement } = await import("./issued-statement.service")
        const { companyId } = row.client
        if (entry.action === "APPROVE_CLIENT_STATEMENT") await unapproveStatement(by.tx, row.id, { id: by.superAdminId, reason, at: new Date() })
        else await deleteStatement(by.tx, { id: row.id, clientId: row.clientId, companyId })
        await AuditLogService.log("ROLL_BACK", "CLIENT_STATEMENT", row.id, {
            ...by, ...(entry.action === "APPROVE_CLIENT_STATEMENT" ? changesOf({ status: "APPROVED" }, { status: "WAITING" }) : {}),
            details: { companyId, clientId: row.clientId, period: (row.statement as unknown as Statement).period, rolledBack: entry.action, reason },
        })
    },
}

const ADJUSTMENT = {
    id: true, userId: true, type: true, amount: true, unit: true, reason: true, status: true, month: true, year: true, createdAt: true, updatedAt: true,
    user: { select: { companyId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
} as const
type Adjustment = Prisma.SalaryAdjustmentGetPayload<{ select: typeof ADJUSTMENT }>

const adjustmentId = (entry: Entry): string | null => {
    const id = detailsOf(entry).adjId
    return typeof id === "string" && id ? id : null
}

/**
 * The month a final settlement paid. The last working day is kept as its last
 * instant where the company was then, and its time zone may have changed
 * since, so the day is read from what that midnight was in UTC (Codex on PR
 * 598): up to 12:00 it's the end of the day before, west of UTC, and from
 * 10:00 that of its own day, as far as UTC+14. Between them it may be either,
 * and both months count as paid.
 */
export function settledMonthsOf(lastWorkingDay: Date): string[] {
    const end = lastWorkingDay.getTime() + 1, hour = (end % 86_400_000) / 3_600_000
    return [...(hour <= 12 ? [end - 86_400_000] : []), ...(hour >= 10 ? [end] : [])].map(at => dayOf(new Date(at)).slice(0, 7))
}

/** A bonus or a deduction added by hand comes off its month's salary, while that month isn't paid. */
export const ADJUSTMENTS: RollbackKind<Adjustment> = {
    actions: ["ADD_BONUS", "ADD_DEDUCTION"],
    offered: entry => !!adjustmentId(entry),
    async read(db, entries) {
        const rows = await db.salaryAdjustment.findMany({ where: { id: { in: [...new Set(entries.flatMap(e => adjustmentId(e) ?? []))] } }, select: ADJUSTMENT })
        const active = rows.filter(a => a.status === "ACTIVE")
        const [runs, settlements] = active.length === 0 ? [[], []] : await Promise.all([
            db.payrollRun.findMany({
                where: { status: { in: ["APPROVED", "PAID"] }, OR: active.map(a => ({ companyId: a.user.companyId ?? "", month: a.month, year: a.year })) },
                select: { companyId: true, month: true, year: true },
            }),
            db.finalSettlement.findMany({ where: { userId: { in: [...new Set(active.map(a => a.userId))] } }, select: { userId: true, lastWorkingDay: true, createdAt: true } }),
        ])
        const paid = new Set(runs.map(r => `${r.companyId}:${monthKeyOf(r.year, r.month)}`))
        // A final settlement made since took the leaving month's as they were.
        const settled = settlements.map(s => ({ ...s, months: settledMonthsOf(s.lastWorkingDay) }))
        const byId = new Map(rows.map(a => [a.id, a]))
        return entry => {
            const row = byId.get(adjustmentId(entry) ?? "")
            if (!row || row.userId !== entry.entityId) return closed("GONE")
            const month = monthKeyOf(row.year, row.month)
            const why = row.status !== "ACTIVE" ? "CHANGED"
                : paid.has(`${row.user.companyId}:${month}`) || settled.some(s => s.userId === row.userId && s.months.includes(month) && s.createdAt >= row.createdAt) ? "MONTH_PAID" : null
            const amount = Number(row.amount)
            return {
                row, why,
                item: {
                    seenAt: row.updatedAt.toISOString(), will: entry.action as "ADD_BONUS" | "ADD_DEDUCTION", purpose: row.reason, month,
                    ...(row.unit === "EGP" ? { amount: amount.toFixed(2) } : { days: amount }),
                    name: personName(row.user, "en"), nameAr: nameInArabic(row.user),
                },
            }
        }
    },
    // The month's, as approving its payroll and ending a contract take.
    lock: async (tx, _entry, row) => { if (row.user.companyId) await lockMonths(tx, row.user.companyId, [monthKeyOf(row.year, row.month)]) },
    async undo(entry, row, { by, reason }) {
        const { SalaryService } = await import("./salary.service")
        await SalaryService.takeOffMonth(by.tx, row, "ROLLED_BACK")
        await AuditLogService.log("ROLL_BACK", "SALARY", row.userId, {
            ...by, ...changesOf({ status: "ACTIVE" }, { status: "ROLLED_BACK" }),
            details: {
                companyId: row.user.companyId, targetUserId: row.userId, adjId: row.id, amount: Number(row.amount), unit: row.unit, month: row.month, year: row.year,
                originalReason: row.reason, rolledBack: entry.action, reason,
            },
        })
        // They were told of it as it was added.
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notify(row.userId, row.type === "BONUS" ? "BONUS_ADDED" : "DEDUCTION_ADDED",
            { key: row.type === "BONUS" ? "notice_bonus_rolled_back" : "notice_deduction_rolled_back" }, row.userId, by.tx)
    },
}
