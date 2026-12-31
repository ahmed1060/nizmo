import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { dayRange } from "@/lib/day-range"
import { calendarDateStr } from "@/lib/time"
import { lockReceipts } from "./cost-receipts"
import { AuditLogService } from "./audit-log.service"
import { lockExpenseClient, mayIssueClientStatement } from "./client-expense.service"
import { seesClient } from "./client-visibility"
import { PACKAGE_FACTS } from "./company-package"
import { hasModule, resolveBundles } from "@/lib/features/bundles"
import { cents } from "@/lib/task-costs"
import { STATEMENT_MAX_CHARGES, byCostName, numberReceipts, statementPeriod, statementTotals, type Statement, type StatementView } from "@/lib/client-statement"

/**
 * A client's statement (CLIENTS_PLAN.md §6.9; DESIGN.md §5.5, Client
 * statement): the charges added to its tasks in a period, in the company's
 * own days, and not left off its bill, oldest first, each as it is today;
 * and what's still due from before the period.
 *
 * The same charges by cost name too: under the saved list's name a charge
 * was picked from, as the list has it now, or a name a typed one matches,
 * the company's own saved cost names first.
 *
 * Only for whoever sees the client, and all the company's charges. A Team Leader sees their
 * team's tasks' only, and a statement that left some out would mislead the
 * client it's sent to. Read from the client's own company, so a Super Admin
 * gets any client's, whichever company they picked.
 */
type Viewer = Actor & { id: string }
type StatementInput = { clientId?: string; from?: string; to?: string; issuedId?: string }

export async function statementsEnabled(db: Prisma.TransactionClient, companyId: string): Promise<boolean> {
    const company = await db.company.findUnique({ where: { id: companyId }, select: { package: PACKAGE_FACTS } })
    return !!company?.package && hasModule(resolveBundles(company.package), "TAX_POSITION")
}

export const statementIssueOrder = [{ issuedAt: "desc" }, { id: "desc" }] as const

export async function clientStatement(user: Viewer, input: StatementInput, now: Date = new Date()): Promise<Statement> {
    return readStatement(prisma, user, input, now, true)
}

async function readStatement(db: Prisma.TransactionClient, user: Viewer, input: StatementInput, now: Date, includeHistory: boolean): Promise<Statement> {
    if (!input.clientId) throw new Error("STATEMENT_CLIENT_REQUIRED")
    if (!canCompanyWide(user, "charges.view")) throw new Error("STATEMENT_COMPANY_WIDE")
    const client = await db.client.findUnique({ where: { id: input.clientId }, select: { id: true, name: true, nameAr: true, ownerName: true, ownerNameAr: true, companyId: true } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId }, db)) throw new Error("CLIENT_NOT_FOUND")

    const portalEnabled = await statementsEnabled(db, client.companyId)
    if (input.issuedId) {
        const copy = await db.issuedClientStatement.findFirst({ where: { id: input.issuedId, clientId: client.id }, select: { statement: true, withReceipts: true, view: true } })
        if (!copy) throw new Error("CLIENT_NOT_FOUND")
        return {
            ...(copy.statement as unknown as Statement),
            issuedCopyId: input.issuedId,
            portalEnabled,
            ...(copy.withReceipts === null ? {} : {
                issuedOptions: { withReceipts: copy.withReceipts, view: copy.view === "name" ? "name" : "every" },
            }),
        }
    }

    const [company, timeZone] = await Promise.all([
        db.company.findUnique({ where: { id: client.companyId }, select: { name: true, nameAr: true, logoUrl: true } }),
        filterTimeZone(client.companyId, db),
    ])
    const issuedOn = calendarDateStr(now, timeZone)
    const period = statementPeriod(input.from, input.to, issuedOn)
    // Both of its days are days, so both ends are there.
    const range = dayRange(period.from, period.to, timeZone) as { gte: Date; lte: Date }
    const tasks: Prisma.TaskWhereInput = { clientId: client.id, companyId: client.companyId }

    const clientExpenses = { clientId: client.id, companyId: client.companyId }
    const [rows, before, saved, expenses, earlierExpenses, latest] = await Promise.all([
        db.taskCost.findMany({
            where: { notCharged: false, createdAt: range, task: tasks },
            select: {
                id: true, amount: true, serviceFee: true, description: true, receiptUrl: true, collectedAt: true, createdAt: true,
                task: { select: { id: true, title: true } },
                nameEntry: { select: { name: true } },
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            // One more than it holds, to know when there are more.
            take: STATEMENT_MAX_CHARGES + 1,
        }),
        db.taskCost.aggregate({
            where: { notCharged: false, collectedAt: null, createdAt: { lt: range.gte }, task: tasks },
            _sum: { amount: true, serviceFee: true },
            _count: { _all: true },
        }),
        // The company's own saved cost names, archived too: a name it no
        // longer offers is still the name. Those in use first, then oldest.
        db.listEntry.findMany({
            where: { companyId: client.companyId, kind: "COST_NAME" },
            select: { name: true, archivedAt: true, createdAt: true },
        }),
        db.clientExpense.findMany({
            where: { ...clientExpenses, approvedAt: range },
            select: { id: true, purpose: true, amount: true, fee: true, approvedAt: true, collectedAt: true, receiptUrl: true, nameEntry: { select: { name: true } } },
            orderBy: [{ approvedAt: "asc" }, { id: "asc" }],
            take: STATEMENT_MAX_CHARGES + 1,
        }),
        db.clientExpense.aggregate({
            where: { ...clientExpenses, approvedAt: { lt: range.gte }, collectedAt: null },
            _sum: { amount: true, fee: true }, _count: { _all: true },
        }),
        includeHistory && !portalEnabled ? db.issuedClientStatement.findFirst({
            where: { clientId: client.id }, select: { id: true }, orderBy: [...statementIssueOrder],
        }) : null,
    ])
    if (rows.length + expenses.length > STATEMENT_MAX_CHARGES) throw new Error("STATEMENT_TOO_MANY")

    const taskLines = rows.map(r => {
        const [paid, fee] = [Number(r.amount), Number(r.serviceFee)]
        return {
            id: r.id,
            at: r.createdAt,
            entryName: r.nameEntry?.name ?? null,
            day: calendarDateStr(r.createdAt, timeZone),
            description: r.description,
            task: r.task,
            paid,
            fee,
            total: cents(paid + fee),
            collectedOn: r.collectedAt ? calendarDateStr(r.collectedAt, timeZone) : null,
            receiptUrl: r.receiptUrl,
        }
    })
    const expenseLines = expenses.map(row => ({
        id: row.id, at: row.approvedAt!, day: calendarDateStr(row.approvedAt!, timeZone), description: row.purpose,
        entryName: row.nameEntry?.name ?? null, task: null, clientExpense: { companyId: client.companyId },
        paid: Number(row.amount), fee: Number(row.fee), total: cents(Number(row.amount) + Number(row.fee)),
        collectedOn: row.collectedAt ? calendarDateStr(row.collectedAt, timeZone) : null, receiptUrl: row.receiptUrl,
    }))
    const lines = [...taskLines, ...expenseLines].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))
    const savedNames = saved
        .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || a.createdAt.getTime() - b.createdAt.getTime())
        .map(e => e.name)
    const names = byCostName(lines, savedNames)
    const charges = numberReceipts(lines.map(line => ({
        id: line.id, day: line.day, description: line.description, task: line.task,
        paid: line.paid, fee: line.fee, total: line.total, collectedOn: line.collectedOn, receiptUrl: line.receiptUrl,
        ...("clientExpense" in line ? { clientExpense: line.clientExpense } : {}),
    })))
    const statement: Statement = {
        company: { name: company?.name ?? "", nameAr: company?.nameAr ?? null, logoUrl: company?.logoUrl ?? null },
        // Its name and its owner's in both languages, shown in the page's (PR 417).
        client: { id: client.id, name: client.name, nameAr: client.nameAr, ownerName: client.ownerName, ownerNameAr: client.ownerNameAr },
        period,
        issuedOn,
        charges,
        names,
        totals: statementTotals(charges, {
            amount: Number(before._sum.amount ?? 0) + Number(before._sum.serviceFee ?? 0)
                + Number(earlierExpenses._sum.amount ?? 0) + Number(earlierExpenses._sum.fee ?? 0),
            count: before._count._all + earlierExpenses._count._all,
        }),
    }
    if (expenses.length || earlierExpenses._count._all || (portalEnabled && (rows.length || before._count._all))) {
        statement.issue = { token: createHash("sha256").update(JSON.stringify(statement)).digest("hex"), allowed: mayIssueClientStatement(user) }
    }
    if (portalEnabled) statement.portalEnabled = true
    if (latest) statement.latestIssuedCopyId = latest.id
    return statement
}

export async function issueClientStatement(user: Viewer, input: StatementInput & { token: string; withReceipts?: boolean; view?: StatementView }, now: Date = new Date()) {
    if (!mayIssueClientStatement(user)) throw new Error("CLIENT_EXPENSE_FORBIDDEN")
    const clientId = input.clientId
    if (!clientId) throw new Error("STATEMENT_CLIENT_REQUIRED")
    return prisma.$transaction(async tx => {
        const client = await lockExpenseClient(tx, clientId)
        if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId, companyId: client.companyId }, tx)) throw new Error("CLIENT_NOT_FOUND")
        // A package or logo update waits until this copy has finished saving.
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${client.companyId} FOR SHARE`
        const portalEnabled = await statementsEnabled(tx, client.companyId)
        const withReceipts = !portalEnabled || input.withReceipts !== false
        const view = portalEnabled && input.view === "name" ? "name" : "every"
        const fingerprint = portalEnabled
            ? createHash("sha256").update(JSON.stringify([input.token, withReceipts, view])).digest("hex")
            : input.token
        const prior = await tx.issuedClientStatement.findUnique({
            where: { clientId_fingerprint: { clientId, fingerprint } }, select: { id: true },
        })
        if (prior) return prior

        const statement = await readStatement(tx, user, { clientId, from: input.from, to: input.to }, now, false)
        if (!statement.issue || statement.issue.token !== input.token) throw new Error("CLIENT_STATEMENT_CHANGED")
        const snapshot: Statement = { ...statement }
        delete snapshot.issue
        delete snapshot.portalEnabled
        if (!withReceipts) snapshot.charges = snapshot.charges.map(row => ({ ...row, receipt: null }))
        const receiptUrls = snapshot.charges.flatMap(row => row.receipt ? [row.receipt.url] : [])
        if (receiptUrls.length) {
            await lockReceipts(tx, receiptUrls)
            const latest = await readStatement(tx, user, { clientId, from: input.from, to: input.to }, now, false)
            if (latest.issue?.token !== input.token) throw new Error("CLIENT_STATEMENT_CHANGED")
        }
        const timeZone = await filterTimeZone(client.companyId, tx)
        const range = dayRange(statement.period.from, statement.period.to, timeZone) as { gte: Date; lte: Date }
        const copy = await tx.issuedClientStatement.create({
            data: {
                clientId, issuedAt: now, fingerprint, statement: snapshot as Prisma.InputJsonValue,
                issuedById: user.id,
                ...(portalEnabled ? { withReceipts, view } : {}),
                logoUrl: snapshot.company.logoUrl,
                receiptUrls,
            },
            select: { id: true },
        })
        // Earlier due expenses are shown in the opening balance of this copy.
        await tx.clientExpense.updateMany({
            where: { clientId, companyId: client.companyId, issuedAt: null, OR: [{ approvedAt: range }, { approvedAt: { lt: range.gte }, collectedAt: null }] },
            data: { issuedAt: now, issuedStatementId: copy.id },
        })
        await AuditLogService.log("ISSUE_CLIENT_STATEMENT", "CLIENT_STATEMENT", copy.id, {
            tx, ...(user.role === "SUPER_ADMIN" ? { superAdminId: user.id } : { userId: user.id }),
            details: { companyId: client.companyId, clientId, period: statement.period },
        })
        return copy
    })
}
