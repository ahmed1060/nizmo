import { statementApprovalNotice } from "@/lib/client-statement-notice"
import { addStatementApprovalNotices, removeStatementApprovalNotices, type StatementNoticeDelivery } from "./client-notifications.service"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { calendarDateStr } from "@/lib/time"
import { reasonOf } from "@/lib/expenses"
import { nameInArabic } from "@/lib/names"
import { type IssuedStatementRow, type StaffStatementRow, type Statement, type StatementDecision } from "@/lib/client-statement"
import { AuditLogService } from "./audit-log.service"
import { lockExpenseClient } from "./client-expense.service"
import { seesClient } from "./client-visibility"
import { statementIssueOrder, statementsEnabled } from "./client-statement.service"
import { filterTimeZone } from "./filter-zone"
import { isPortalPreviewScope } from "./client-portal-preview.service"
import { CLIENT_SESSION, clientPortalOpen } from "@/lib/client-sign-in"
import { portalLogoHref } from "@/lib/stored-files"

type Staff = Actor & { id: string }
type PortalViewer = { id: string; companyId: string; clientId: string }

const selectCopy = {
    id: true, issuedById: true, withReceipts: true, view: true, approvedAt: true, statement: true,
} satisfies Prisma.IssuedClientStatementSelect
type Copy = Prisma.IssuedClientStatementGetPayload<{ select: typeof selectCopy }>

function rowOf(copy: Copy, number: number, zone: string): IssuedStatementRow {
    const snapshot = copy.statement as unknown as Statement
    return {
        id: copy.id, number, period: snapshot.period, totals: snapshot.totals,
        issuedOn: snapshot.issuedOn, withReceipts: copy.withReceipts === true,
        approvedOn: copy.approvedAt && calendarDateStr(copy.approvedAt, zone),
    }
}

async function mayApprove(db: Prisma.TransactionClient, actor: Staff, companyId: string) {
    if (!can(actor, "client_statements.approve", { companyId })) return false
    if (actor.role === "SUPER_ADMIN") return true
    return !!await db.user.findFirst({
        where: { id: actor.id, companyId, assignedRole: { builtIn: "ADMIN" } },
        select: { id: true },
    })
}

async function hasCollectedExpenses(db: Prisma.TransactionClient, clientId: string, statementId: string) {
    return !!await db.clientExpense.findFirst({
        where: { clientId, issuedStatementId: statementId, collectedAt: { not: null } },
        select: { id: true },
    })
}

/**
 * Copies issued before issuedById was kept: whether `actor` may approve each,
 * by the audit log's ISSUE_CLIENT_STATEMENT event. That event is pruned after
 * 90 days (MaintenanceService.pruneOldLogs), so a copy whose issuer is no
 * longer known can't be approved by anyone: an unknown issuer isn't proof that
 * the approver is someone else. Such a copy can be deleted, if it's the latest,
 * and issued again.
 */
async function legacyApprovable(db: Prisma.TransactionClient, ids: string[], actor: Staff) {
    if (!ids.length) return new Set<string>()
    const events = await db.auditLog.findMany({
        where: { action: "ISSUE_CLIENT_STATEMENT", entityType: "CLIENT_STATEMENT", entityId: { in: ids } },
        select: { entityId: true, userId: true, superAdminId: true },
    })
    const known = new Set<string>(), own = new Set<string>()
    for (const event of events) {
        if (!event.userId && !event.superAdminId) continue
        known.add(event.entityId)
        const mine = actor.role === "SUPER_ADMIN" ? event.superAdminId === actor.id : event.userId === actor.id
        if (mine) own.add(event.entityId)
    }
    return new Set(ids.filter(id => known.has(id) && !own.has(id)))
}

export async function staffIssuedStatements(actor: Staff, clientId: string): Promise<{ client: { name: string; nameAr: string | null }; rows: StaffStatementRow[] } | null> {
    if (!canCompanyWide(actor, "charges.view")) throw new Error("STATEMENT_COMPANY_WIDE")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { companyId: true, name: true, nameAr: true } })
    if (!client || (actor.role !== "SUPER_ADMIN" && actor.companyId !== client.companyId) || !await seesClient(actor, { clientId, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
    if (!await statementsEnabled(prisma, client.companyId)) return null

    const [copies, zone, approve] = await Promise.all([
        prisma.issuedClientStatement.findMany({ where: { clientId }, orderBy: [...statementIssueOrder], select: selectCopy }),
        filterTimeZone(client.companyId),
        mayApprove(prisma, actor, client.companyId),
    ])
    const ids = [...new Set(copies.flatMap(copy => copy.issuedById ? [copy.issuedById] : []))]
    const mayDeleteLatest = can(actor, "client_statements.delete", client) && !!copies[0] && !copies[0].approvedAt
    const [people, admins, legacyOk, collected] = await Promise.all([
        ids.length ? prisma.user.findMany({
            where: { id: { in: ids }, companyId: client.companyId },
            select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
        }) : [],
        ids.length ? prisma.superAdmin.findMany({
            where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true },
        }) : [],
        approve ? legacyApprovable(prisma, copies.filter(copy => !copy.issuedById).map(copy => copy.id), actor) : new Set<string>(),
        mayDeleteLatest ? hasCollectedExpenses(prisma, clientId, copies[0].id) : false,
    ])
    const names = new Map([
        ...people.map(person => [person.id, { name: `${person.firstName} ${person.lastName}`, nameAr: nameInArabic(person) }] as const),
        ...admins.map(person => [person.id, { name: `${person.firstName} ${person.lastName}`, nameAr: null }] as const),
    ])
    const rows = copies.map((copy, index) => ({
        ...rowOf(copy, copies.length - index, zone),
        issuer: names.get(copy.issuedById ?? "") ?? null,
        canApprove: approve && !copy.approvedAt && (copy.issuedById ? copy.issuedById !== actor.id : legacyOk.has(copy.id)),
        canUnapprove: approve && !!copy.approvedAt,
        canDelete: mayDeleteLatest && index === 0 && !collected,
    }))
    return { client: { name: client.name, nameAr: client.nameAr }, rows }
}

export async function decideIssuedStatement(actor: Staff, clientId: string, id: string, decision: StatementDecision, rawReason: unknown, now = new Date()) {
    if (!canCompanyWide(actor, "charges.view")) throw new Error("STATEMENT_COMPANY_WIDE")
    const reason = reasonOf(rawReason)
    if (decision !== "approve" && !reason) throw new Error("STATEMENT_REASON_REQUIRED")

    return prisma.$transaction(async tx => {
        // Issue, decide and unlock serialize on the same client row.
        const client = await lockExpenseClient(tx, clientId)
        if (!client || (actor.role !== "SUPER_ADMIN" && actor.companyId !== client.companyId) || !await seesClient(actor, { clientId, companyId: client.companyId }, tx) || !await statementsEnabled(tx, client.companyId)) throw new Error("CLIENT_NOT_FOUND")
        const allowed = decision === "delete"
            ? can(actor, "client_statements.delete", client)
            : await mayApprove(tx, actor, client.companyId)
        if (!allowed) throw new Error("STATEMENT_ACTION_FORBIDDEN")
        const copy = await tx.issuedClientStatement.findFirst({ where: { id, clientId }, select: { ...selectCopy, issuedAt: true } })
        if (!copy) throw new Error("CLIENT_NOT_FOUND")

        let auditAction: string
        let delivery: StatementNoticeDelivery | undefined
        if (decision === "approve") {
            if (copy.issuedById === actor.id) throw new Error("STATEMENT_SELF_APPROVAL")
            if (!copy.issuedById && !(await legacyApprovable(tx, [id], actor)).has(id)) throw new Error("STATEMENT_ISSUER_UNKNOWN")
            if (copy.approvedAt) return
            await tx.issuedClientStatement.update({ where: { id }, data: { approvedAt: now, approvedById: actor.id } })
            const number = await statementNumber(tx, clientId, copy)
            delivery = {
                statementId: id, approvedAt: now, clientId, companyId: client.companyId,
                text: statementApprovalNotice(number, (copy.statement as unknown as Statement).period),
            }
            await addStatementApprovalNotices(tx, delivery)
            auditAction = "APPROVE_CLIENT_STATEMENT"
        } else if (decision === "unapprove") {
            if (!copy.approvedAt) return
            await unapproveStatement(tx, id, { id: actor.id, reason: reason!, at: now })
            auditAction = "UNAPPROVE_CLIENT_STATEMENT"
        } else {
            const latest = await tx.issuedClientStatement.findFirst({
                where: { clientId }, orderBy: [...statementIssueOrder], select: { id: true },
            })
            if (latest?.id !== id || copy.approvedAt) throw new Error("STATEMENT_DELETE_UNAVAILABLE")
            // Collection uses the same client lock, so it cannot move between
            // this check and unlocking the expenses.
            if (await hasCollectedExpenses(tx, clientId, id)) throw new Error("STATEMENT_HAS_COLLECTED_EXPENSES")
            await deleteStatement(tx, { id, clientId, companyId: client.companyId })
            auditAction = "DELETE_CLIENT_STATEMENT"
        }
        await AuditLogService.log(auditAction, "CLIENT_STATEMENT", id, {
            tx, ...(actor.role === "SUPER_ADMIN" ? { superAdminId: actor.id } : { userId: actor.id }),
            details: { companyId: client.companyId, clientId, period: (copy.statement as unknown as Statement).period, ...(reason ? { reason } : {}) },
        })
        return delivery
    })
}

/**
 * An approved copy back to waiting for approval, and the client's notices of it
 * gone. In the caller's transaction, under the client's lock, which checks it
 * may be and writes the act's entry.
 */
export async function unapproveStatement(tx: Prisma.TransactionClient, id: string, by: { id: string; reason: string; at: Date }) {
    await tx.issuedClientStatement.update({
        where: { id },
        data: { approvedAt: null, approvedById: null, unapprovedAt: by.at, unapprovedById: by.id, unapprovedReason: by.reason },
    })
    await removeStatementApprovalNotices(tx, id)
}

/** A copy deleted, and its expenses free to go on another, on the same terms. */
export async function deleteStatement(tx: Prisma.TransactionClient, copy: { id: string; clientId: string; companyId: string }) {
    await tx.clientExpense.updateMany({
        where: { companyId: copy.companyId, clientId: copy.clientId, issuedStatementId: copy.id },
        data: { issuedAt: null, issuedStatementId: null },
    })
    await tx.issuedClientStatement.delete({ where: { id: copy.id } })
}

function statementNumber(db: Prisma.TransactionClient, clientId: string, copy: { id: string; issuedAt: Date }) {
    return db.issuedClientStatement.count({
        where: {
            clientId,
            OR: [{ issuedAt: { lt: copy.issuedAt } }, { issuedAt: copy.issuedAt, id: { lte: copy.id } }],
        },
    })
}

/** Recheck account ownership and whether the package still permits portal access. */
async function portalStatementAccount(viewer: PortalViewer) {
    if (isPortalPreviewScope(viewer)) return viewer
    const account = await prisma.clientAccount.findUnique({ where: { id: viewer.id }, select: CLIENT_SESSION })
    return account?.clientId === viewer.clientId && account.companyId === viewer.companyId && clientPortalOpen(account) ? account : null
}

export async function portalIssuedStatements(viewer: PortalViewer) {
    if (!await portalStatementAccount(viewer)) return null
    const [copies, zone] = await Promise.all([
        prisma.issuedClientStatement.findMany({ where: { clientId: viewer.clientId }, orderBy: [...statementIssueOrder], select: selectCopy }),
        filterTimeZone(viewer.companyId),
    ])
    return copies
        .map((copy, index) => ({ copy, number: copies.length - index }))
        .filter(({ copy }) => copy.approvedAt)
        .sort((a, b) => b.copy.approvedAt!.getTime() - a.copy.approvedAt!.getTime() || b.number - a.number)
        .map(({ copy, number }) => rowOf(copy, number, zone))
}

async function portalCopy(viewer: PortalViewer, id: string) {
    if (!await portalStatementAccount(viewer)) return null
    return prisma.issuedClientStatement.findFirst({
        where: { id, clientId: viewer.clientId, approvedAt: { not: null } },
        select: { ...selectCopy, issuedAt: true },
    })
}

export async function portalIssuedStatement(viewer: PortalViewer, id: string) {
    const copy = await portalCopy(viewer, id)
    if (!copy) return null
    const [number, zone] = await Promise.all([
        statementNumber(prisma, viewer.clientId, copy),
        filterTimeZone(viewer.companyId),
    ])
    const snapshot = copy.statement as unknown as Statement
    const statement: Statement = {
        ...snapshot,
        company: { ...snapshot.company, logoUrl: portalLogoHref(snapshot.company.logoUrl) },
        charges: snapshot.charges.map(row => ({
            ...row,
            clientExpense: undefined,
            receipt: copy.withReceipts && row.receipt
                ? { ...row.receipt, url: `/api/portal/statements/${encodeURIComponent(id)}/receipts/${row.receipt.number}` }
                : null,
        })),
    }
    return { row: rowOf(copy, number, zone), statement, view: copy.view === "name" ? "name" as const : "every" as const }
}

export async function portalStatementReceipt(viewer: PortalViewer, id: string, number: number) {
    const copy = await portalCopy(viewer, id)
    if (!copy?.withReceipts) return null
    const { charges } = copy.statement as unknown as Statement
    return charges.find(charge => charge.receipt?.number === number)?.receipt ?? null
}
