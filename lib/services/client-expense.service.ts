import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { mayApproveClientExpenses, mayRecordClientExpenses, type ClientExpenseCorrection, type ClientExpenseList, type ClientExpenseStatus, type ClientExpenseTotal } from "@/lib/client-expenses"
import { dayRange } from "@/lib/day-range"
import { calendarYear } from "@/lib/time"
import { filterTimeZone, periodIn } from "./filter-zone"
import { amountOf, reasonOf, receiptNeeded } from "@/lib/expenses"
import { assertStepUp } from "@/lib/step-up"
import { mayDeleteWaitingCosts } from "@/lib/waiting-costs"
import { changesOf, type AuditChanges } from "@/lib/audit-changes"
import { AuditLogService } from "./audit-log.service"
import { ofSeenClients, seenClients, seesClient } from "./client-visibility"
import { checkReceipts, receiptTaken, removeReceipts } from "./cost-receipts"
import { checkExpenseFields, type ExpenseDraft } from "./expense.service"

type Viewer = Actor & { id: string }
type Draft = ExpenseDraft & { fee: unknown }
const auditIds = (actor: Viewer) => actor.role === "SUPER_ADMIN" ? { superAdminId: actor.id } : { userId: actor.id }

export async function lockExpenseClient(tx: Prisma.TransactionClient, clientId: string) {
    return (await tx.$queryRaw<{ companyId: string; archivedAt: Date | null }[]>
        `SELECT "companyId", "archivedAt" FROM "Client" WHERE id = ${clientId} FOR UPDATE`)[0]
}

function ownsCompany(actor: Viewer, companyId: string) {
    return actor.role === "SUPER_ADMIN" || actor.companyId === companyId
}

/** One of their company's, for a client they see (client-visibility.ts); any other is as if it weren't there. */
async function reaches(actor: Viewer, of: { companyId: string; clientId: string }) {
    return ownsCompany(actor, of.companyId) && await seesClient(actor, of)
}

function feeOf(raw: unknown) {
    const parsed = amountOf(raw, { allowZero: true })
    if ("error" in parsed) throw new Error("CLIENT_EXPENSE_FEE_INVALID")
    return parsed.amount.toFixed(2)
}

export async function recordClientExpense(actor: Viewer, clientId: string, draft: Draft) {
    if (!mayRecordClientExpenses(actor)) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    const company = await prisma.client.findUnique({ where: { id: clientId }, select: { companyId: true, archivedAt: true } })
    if (!company || company.archivedAt || !await reaches(actor, { companyId: company.companyId, clientId })) throw new Error("CLIENT_NOT_FOUND")
    const fee = feeOf(draft.fee)
    const fields = await checkExpenseFields(draft, company.companyId, prisma)
    if (fields.receiptUrl) await checkReceipts([fields.receiptUrl], company.companyId, actor.role === "SUPER_ADMIN")
    return prisma.$transaction(async tx => {
        const client = await lockExpenseClient(tx, clientId)
        if (!client || client.archivedAt || client.companyId !== company.companyId) throw new Error("CLIENT_NOT_FOUND")
        if (fields.receiptUrl && await receiptTaken(tx, [fields.receiptUrl], client.companyId)) throw new Error("COST_RECEIPT_INVALID")
        const row = await tx.clientExpense.create({ data: {
            ...fields, amount: fields.amount.toFixed(2), fee, spentOn: new Date(fields.spentOn),
            clientId, companyId: client.companyId, recordedById: actor.role === "SUPER_ADMIN" ? null : actor.id,
        }, select: { id: true } })
        await AuditLogService.log("CREATE_CLIENT_EXPENSE", "CLIENT_EXPENSE", row.id, {
            tx, ...auditIds(actor), details: { companyId: client.companyId, clientId, amount: fields.amount.toFixed(2), fee },
        })
        return row
    })
}

export async function changeClientExpense(actor: Viewer, id: string, command: "edit" | "approve" | "correct", draft: Draft & { seenAt?: unknown; reason?: unknown; clientId?: unknown }) {
    const canReview = mayApproveClientExpenses(actor)
    const lookup = await prisma.clientExpense.findUnique({
        where: { id }, select: { clientId: true, companyId: true, recordedById: true, receiptUrl: true, nameEntryId: true },
    })
    if (!lookup || !await reaches(actor, lookup)) throw new Error("EXPENSE_NOT_FOUND")
    const canEdit = canReview || (mayRecordClientExpenses(actor) && lookup.recordedById === actor.id)
    if (command === "edit" ? !canEdit : !canReview) throw new Error("CLIENT_EXPENSE_FORBIDDEN")

    const fee = command === "approve" ? null : feeOf(draft.fee)
    const fields = command === "edit" ? await checkExpenseFields(draft, lookup.companyId, prisma, lookup.nameEntryId) : null
    const destinationId = command === "edit" && typeof draft.clientId === "string" && draft.clientId ? draft.clientId : lookup.clientId
    // Moved to another client only where they see that one too.
    if (destinationId !== lookup.clientId && !await seesClient(actor, { clientId: destinationId, companyId: lookup.companyId })) throw new Error("CLIENT_NOT_FOUND")
    const correctionReceipt = command === "correct" && !lookup.receiptUrl && typeof draft.receiptUrl === "string" ? draft.receiptUrl.trim() : null
    const newReceipt = correctionReceipt || (fields?.receiptUrl && fields.receiptUrl !== lookup.receiptUrl ? fields.receiptUrl : null)
    if (newReceipt) await checkReceipts([newReceipt], lookup.companyId, actor.role === "SUPER_ADMIN")
    const removed = await prisma.$transaction(async tx => {
        for (const clientId of [...new Set([lookup.clientId, destinationId])].sort()) {
            const client = await lockExpenseClient(tx, clientId)
            if (!client || client.companyId !== lookup.companyId || (clientId !== lookup.clientId && client.archivedAt)) throw new Error("CLIENT_NOT_FOUND")
        }
        const before = await tx.clientExpense.findUnique({ where: { id } })
        if (!before) throw new Error("EXPENSE_NOT_FOUND")
        if (before.clientId !== lookup.clientId) throw new Error("EXPENSE_CHANGED")
        if (command === "approve" && before.approvedAt) return null
        if (draft.seenAt !== before.updatedAt.toISOString()) throw new Error("EXPENSE_CHANGED")

        const audit = (action: string, details: Record<string, string | boolean>, changes: AuditChanges = {}) => AuditLogService.log(action, "CLIENT_EXPENSE", id, {
            tx, ...auditIds(actor), ...changes, details: { companyId: before.companyId, clientId: before.clientId, ...details },
        })

        if (command === "approve") {
            await tx.clientExpense.update({ where: { id }, data: { approvedAt: new Date() } })
            await audit("APPROVE_CLIENT_EXPENSE", { amount: before.amount.toFixed(2), fee: before.fee.toFixed(2) })
            return null
        }
        if (command === "correct") {
            const [company] = await tx.$queryRaw<{ clientExpenseCorrections: boolean; receiptsAsked: boolean; receiptFrom: Prisma.Decimal }[]>
                `SELECT "clientExpenseCorrections", "receiptsAsked", "receiptFrom" FROM "Company" WHERE id = ${before.companyId} FOR SHARE`
            if (!before.approvedAt || before.issuedAt || before.collectedAt || !company?.clientExpenseCorrections) throw new Error("CLIENT_EXPENSE_LOCKED")
            // A recurring fee's row has no expense: only its fee is corrected, and stays above 0 (§7.61).
            const next = before.feeScheduleId ? { amount: 0 } : amountOf(draft.amount)
            if ("error" in next) throw new Error(next.error)
            if (before.feeScheduleId && Number(fee) <= 0) throw new Error("CLIENT_EXPENSE_FEE_INVALID")
            if (!before.feeScheduleId && !before.receiptUrl && !newReceipt && receiptNeeded({ receiptsAsked: company.receiptsAsked, receiptFrom: Number(company.receiptFrom) }, next.amount)) throw new Error("EXPENSE_RECEIPT_NEEDED")
            const reason = reasonOf(draft.reason)
            if (!reason) throw new Error("CLIENT_EXPENSE_REASON_REQUIRED")
            const amount = next.amount.toFixed(2)
            if (before.amount.toFixed(2) === amount && before.fee.toFixed(2) === fee && !newReceipt) return null
            if (newReceipt && await receiptTaken(tx, [newReceipt], before.companyId)) throw new Error("COST_RECEIPT_INVALID")
            await tx.clientExpense.update({ where: { id }, data: { amount, fee: fee!, ...(newReceipt ? { receiptUrl: newReceipt } : {}) } })
            await audit("CORRECT_CLIENT_EXPENSE", { previousAmount: before.amount.toFixed(2), previousFee: before.fee.toFixed(2), amount, fee: fee!, reason })
            return null
        }

        if (!fields || before.approvedAt) throw new Error("CLIENT_EXPENSE_LOCKED")
        if (newReceipt && await receiptTaken(tx, [newReceipt], before.companyId)) throw new Error("COST_RECEIPT_INVALID")
        await tx.clientExpense.update({ where: { id }, data: {
            ...fields, clientId: destinationId, amount: fields.amount.toFixed(2), fee: fee!, spentOn: new Date(fields.spentOn),
        } })
        await audit("UPDATE_CLIENT_EXPENSE", {
            clientId: destinationId, ...(before.receiptUrl && fields.receiptUrl && before.receiptUrl !== fields.receiptUrl && { attachmentReplaced: true }),
        }, changesOf(
            { clientId: before.clientId, amount: before.amount.toFixed(2), fee: before.fee.toFixed(2), date: before.spentOn.toISOString().slice(0, 10), purpose: before.purpose, details: before.details, hasAttachment: !!before.receiptUrl },
            { clientId: destinationId, amount: fields.amount.toFixed(2), fee: fee!, date: fields.spentOn, purpose: fields.purpose, details: fields.details, hasAttachment: !!fields.receiptUrl },
        ))
        return before.receiptUrl !== fields.receiptUrl ? before.receiptUrl : null
    })
    if (removed) await removeReceipts([removed], lookup.companyId)
    return { id }
}

/**
 * Deletes one before it's approved (LATER_CHANGES_PLAN.md §7.66): by whoever
 * recorded it, or by whoever may delete others' before approval, the Super
 * Admin among them. Its receipt goes with it; the audit log keeps what it was.
 */
export async function deleteClientExpense(actor: Viewer, id: string, seenAt: unknown) {
    const lookup = await prisma.clientExpense.findUnique({ where: { id }, select: { clientId: true, companyId: true, recordedById: true } })
    if (!lookup || !await reaches(actor, lookup)) throw new Error("EXPENSE_NOT_FOUND")
    if (lookup.recordedById !== actor.id && !mayDeleteWaitingCosts(actor)) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    const receipt = await prisma.$transaction(async tx => {
        const client = await lockExpenseClient(tx, lookup.clientId)
        const before = client ? await tx.clientExpense.findUnique({ where: { id } }) : null
        if (!before) throw new Error("EXPENSE_NOT_FOUND")
        if (before.approvedAt) throw new Error("CLIENT_EXPENSE_APPROVED")
        if (before.clientId !== lookup.clientId || seenAt !== before.updatedAt.toISOString()) throw new Error("EXPENSE_CHANGED")
        await tx.clientExpense.delete({ where: { id } })
        await AuditLogService.log("DELETE_CLIENT_EXPENSE", "CLIENT_EXPENSE", id, {
            tx, ...auditIds(actor), details: {
                companyId: before.companyId, clientId: before.clientId, createdById: before.recordedById,
                amount: before.amount.toFixed(2), fee: before.fee.toFixed(2), date: before.spentOn.toISOString().slice(0, 10),
                purpose: before.purpose, details: before.details, hasAttachment: !!before.receiptUrl,
            },
        })
        return before.receiptUrl
    })
    if (receipt) await removeReceipts([receipt], lookup.companyId)
    return { id }
}

export function mayIssueClientStatement(actor: Actor) {
    return canCompanyWide(actor, "charges.view") && canCompanyWide(actor, "charges.set")
}

/** Which of a company's client expenses this person sees, by each way they may, for the clients they see: the list's own, and a receipt's. Null for none. */
function clientExpenseScope(actor: Viewer, companyId: string): Prisma.ClientExpenseWhereInput | null {
    if (!ownsCompany(actor, companyId)) return null
    const reached: Prisma.ClientExpenseWhereInput[] = [
        ...(mayRecordClientExpenses(actor) ? [{ recordedById: actor.id }] : []),
        ...(canCompanyWide(actor, "charges.view") ? [{ approvedAt: { not: null } }] : []),
        // Whoever may delete others' before approval sees what's pending, whoever recorded it (§7.66).
        ...(mayDeleteWaitingCosts(actor) ? [{ approvedAt: null }] : []),
    ]
    const within = { companyId, ...ofSeenClients(actor) }
    if (mayApproveClientExpenses(actor)) return within
    return reached.length ? { ...within, OR: reached } : null
}

/** Whether this receipt is on a client's expense this person sees (LATER_CHANGES_PLAN.md §7.77). */
export async function seesClientExpenseReceipt(actor: Viewer, receiptUrl: string): Promise<boolean> {
    const expense = await prisma.clientExpense.findUnique({ where: { receiptUrl }, select: { id: true, companyId: true } })
    if (!expense) return false
    const scope = clientExpenseScope(actor, expense.companyId)
    return !!scope && !!(await prisma.clientExpense.findFirst({ where: { AND: [{ id: expense.id }, scope] }, select: { id: true } }))
}

export async function listClientExpenses(actor: Viewer, input: { companyId: string; page: number; expenseId?: string; status?: ClientExpenseStatus; q?: string; approved?: string | null }): Promise<ClientExpenseList> {
    const { companyId } = input
    const scope = clientExpenseScope(actor, companyId)
    if (!scope) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    const records = mayRecordClientExpenses(actor)
    const reviews = mayApproveClientExpenses(actor)
    const seesPosted = canCompanyWide(actor, "charges.view")
    const collects = can(actor, "charges.collect", { companyId })

    const company = await prisma.company.findUnique({
        where: { id: companyId }, select: { clientExpenseCorrections: true, receiptsAsked: true, receiptFrom: true, costNamesFromListOnly: true },
    })
    if (!company) throw new Error("CLIENT_NOT_FOUND")
    const statusWhere: Record<ClientExpenseStatus, Prisma.ClientExpenseWhereInput> = {
        pending: { approvedAt: null },
        posted: { approvedAt: { not: null }, issuedAt: null },
        issued: { issuedAt: { not: null } },
    }
    // The search box, as the other Costs tabs have it: what it was for, its
    // details, the client's name and who recorded it.
    const q = input.q?.trim().slice(0, 100) ?? ""
    const contains = { contains: q, mode: "insensitive" as const }
    const search: Prisma.ClientExpenseWhereInput[] = q ? [{ OR: [
        { purpose: contains }, { details: contains },
        { client: { name: contains } }, { client: { nameAr: contains } },
        ...(["firstName", "lastName", "firstNameAr", "lastNameAr"] as const).map(field => ({ recordedBy: { [field]: contains } })),
    ] }] : []
    const approvedAt = await periodIn(input.approved, companyId)
    // Joined with AND, so a status or a search never widens what the viewer's scope lets them see.
    const where: Prisma.ClientExpenseWhereInput = {
        AND: [scope, ...(input.status ? [statusWhere[input.status]] : []), ...(approvedAt ? [{ approvedAt }] : []), ...(input.expenseId ? [{ id: input.expenseId }] : []), ...search],
    }
    const timeZone = await filterTimeZone(companyId)
    const yearStart = dayRange(`${calendarYear(new Date(), timeZone)}-01-01`, null, timeZone)!.gte!
    // The three totals above the list, over all the viewer may see, whatever the filter (canvas KwRyaaZ6ZfZ7yeWRRX5TAf).
    const total = (extra: Prisma.ClientExpenseWhereInput) => prisma.clientExpense.aggregate({
        where: { AND: [scope, extra] }, _sum: { amount: true, fee: true }, _count: { _all: true },
    }).then((sum): ClientExpenseTotal => ({
        amount: (sum._sum.amount ?? new Prisma.Decimal(0)).plus(sum._sum.fee ?? 0).toFixed(2), count: sum._count._all,
    }))
    const take = 25
    const [raw, count, clients, pending, posted, issuedThisYear] = await Promise.all([
        prisma.clientExpense.findMany({
            where, skip: (input.page - 1) * take, take, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            include: {
                client: { select: { id: true, name: true, nameAr: true } },
                recordedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            },
        }),
        prisma.clientExpense.count({ where }),
        records ? prisma.client.findMany({
            where: { AND: [{ companyId, archivedAt: null }, seenClients(actor)] }, orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { id: true, name: true, nameAr: true },
        }) : [],
        total(statusWhere.pending),
        total(statusWhere.posted),
        total({ issuedAt: { gte: yearStart } }),
    ])
    // The newest correction of each posted row, for whoever may see the history.
    const corrected = reviews ? raw.filter(row => row.approvedAt).map(row => row.id) : []
    const corrections = corrected.length ? await prisma.auditLog.findMany({
        where: { entityId: { in: corrected }, entityType: "CLIENT_EXPENSE", action: "CORRECT_CLIENT_EXPENSE" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { entityId: true, details: true },
    }) : []
    const lastCorrection = new Map<string, ClientExpenseCorrection["details"]>()
    for (const log of corrections) {
        // Written by changeClientExpense in the same transaction as the correction.
        if (log.entityId && !lastCorrection.has(log.entityId)) lastCorrection.set(log.entityId, log.details as ClientExpenseCorrection["details"])
    }
    // The statement each issued row is on: issuing stamps the expenses with the copy's own time.
    const statements = new Map<string, { id: string; number: number }>()
    if (seesPosted) {
        const issued = [...new Map(raw.filter(row => row.issuedAt).map(row => [`${row.clientId} ${row.issuedAt!.toISOString()}`, row])).values()]
        await Promise.all(issued.map(async row => {
            const copy = await prisma.issuedClientStatement.findFirst({
                where: { clientId: row.clientId, issuedAt: row.issuedAt! }, select: { id: true }, orderBy: { id: "asc" },
            })
            if (!copy) return
            const number = await prisma.issuedClientStatement.count({ where: { clientId: row.clientId, issuedAt: { lte: row.issuedAt! } } })
            statements.set(`${row.clientId} ${row.issuedAt!.toISOString()}`, { id: copy.id, number })
        }))
    }
    const rows = raw.map(row => ({
        id: row.id, purpose: row.purpose, details: row.details, nameEntryId: row.nameEntryId,
        receiptUrl: row.receiptUrl, client: row.client, recordedBy: row.recordedBy, fromSchedule: !!row.feeScheduleId,
        amount: row.amount.toFixed(2), fee: row.fee.toFixed(2), spentOn: row.spentOn.toISOString().slice(0, 10),
        approvedAt: row.approvedAt?.toISOString() ?? null, collectedAt: row.collectedAt?.toISOString() ?? null, issuedAt: row.issuedAt?.toISOString() ?? null,
        updatedAt: row.updatedAt.toISOString(),
        lastCorrection: lastCorrection.get(row.id) ?? null,
        statement: row.issuedAt ? statements.get(`${row.clientId} ${row.issuedAt.toISOString()}`) ?? null : null,
        mayEdit: !row.approvedAt && (reviews || row.recordedById === actor.id),
        mayApprove: !row.approvedAt && reviews,
        mayDelete: !row.approvedAt && (row.recordedById === actor.id || mayDeleteWaitingCosts(actor)),
        mayCorrect: !!row.approvedAt && !row.issuedAt && !row.collectedAt && reviews && company.clientExpenseCorrections,
        mayCollect: !!row.issuedAt && collects,
        maySeeHistory: !!row.approvedAt && reviews,
    }))
    return {
        rows, totals: { pending, posted, issuedThisYear }, clients, pages: Math.ceil(count / take), records, namesFromList: company.costNamesFromListOnly,
        rule: { receiptsAsked: company.receiptsAsked, receiptFrom: Number(company.receiptFrom) },
    }
}

export async function setClientExpenseCollection(session: { user: Viewer & { mfaEnabled?: boolean; stepUpAt?: number } }, id: string, collected: boolean, seenAt: unknown) {
    const actor = session.user
    const lookup = await prisma.clientExpense.findUnique({ where: { id }, select: { companyId: true, clientId: true } })
    if (!lookup || !await reaches(actor, lookup)) throw new Error("EXPENSE_NOT_FOUND")
    if (!can(actor, "charges.collect", { companyId: lookup.companyId })) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    await assertStepUp(session, "charges.collect")
    await prisma.$transaction(async tx => {
        if (!(await lockExpenseClient(tx, lookup.clientId))) throw new Error("EXPENSE_NOT_FOUND")
        const row = await tx.clientExpense.findUnique({ where: { id } })
        if (!row?.issuedAt) throw new Error("CLIENT_EXPENSE_ISSUE_REQUIRED")
        if (row.clientId !== lookup.clientId) throw new Error("EXPENSE_CHANGED")
        if (!!row.collectedAt === collected) return
        if (seenAt !== row.updatedAt.toISOString()) throw new Error("EXPENSE_CHANGED")
        await tx.clientExpense.update({ where: { id }, data: { collectedAt: collected ? new Date() : null } })
        await AuditLogService.log(collected ? "COLLECT_CLIENT_EXPENSE" : "UNCOLLECT_CLIENT_EXPENSE", "CLIENT_EXPENSE", id, {
            tx, ...auditIds(actor), details: { ...lookup, amount: row.amount.toFixed(2), fee: row.fee.toFixed(2) },
        })
    })
    return { id }
}

export async function clientExpenseCorrections(actor: Viewer, id: string): Promise<ClientExpenseCorrection[]> {
    if (!mayApproveClientExpenses(actor)) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    const row = await prisma.clientExpense.findUnique({ where: { id }, select: { companyId: true, clientId: true } })
    if (!row || !await reaches(actor, row)) throw new Error("EXPENSE_NOT_FOUND")
    const logs = await prisma.auditLog.findMany({
        where: { entityId: id, entityType: "CLIENT_EXPENSE", action: "CORRECT_CLIENT_EXPENSE" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
            id: true, createdAt: true, details: true,
            user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            superAdmin: { select: { firstName: true, lastName: true } },
        },
    })
    return logs.map(log => ({
        id: log.id, createdAt: log.createdAt.toISOString(), reviewer: log.user ?? log.superAdmin,
        // Written by changeClientExpense in the same transaction as the correction.
        details: log.details as ClientExpenseCorrection["details"],
    }))
}
