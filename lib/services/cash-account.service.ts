import type { Prisma } from "@prisma/client"
import type { Session } from "next-auth"
import { can } from "@/lib/permissions/can"
import type { Actor } from "@/lib/permissions/can"
import { prisma } from "@/lib/prisma"
import { cashAdvancesInUse } from "@/lib/cash-advances"
import { assertStepUp } from "@/lib/step-up"
import type { CashAccountAction } from "@/lib/cash-accounts"
import { arabicNames } from "@/lib/names/arabic"
import type { Paging } from "@/lib/pagination"
import { changesOf } from "@/lib/audit-changes"
import { AuditLogService } from "./audit-log.service"

type Transaction = Prisma.TransactionClient
type AccountScope = { id: string; companyId: string }
type Recorder = { id: string; name?: string | null }
const accountFields = { id: true, name: true, balance: true, companyId: true } as const
/** What the list says of an account's newest movement. */
const lastMovement = { kind: true, createdAt: true, recipientId: true, recipientName: true, reverses: { select: { title: true } } } as const

export async function lockCashAccount(tx: Transaction, companyId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM "CashAccount" WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`
    const account = await tx.cashAccount.findFirst({ where: { id, companyId }, select: accountFields })
    if (!account) throw new Error("CASH_ACCOUNT_NOT_FOUND")
    return account
}

export async function lockCashRequest(tx: Transaction, key: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cash-request:${key}`}, 0))::text`
}

/** Who an entry is by: a Super Admin, or one of the company's. */
const auditIds = (user: { id: string; role?: string | null }) => user.role === "SUPER_ADMIN" ? { superAdminId: user.id } : { userId: user.id }

function canManage(user: Actor, companyId: string) {
    return can(user, "cash_accounts.manage", { companyId })
}

export async function cashAccountCompany(companyId: string, db: Transaction = prisma) {
    const company = await db.company.findUnique({ where: { id: companyId },
        select: { cashAdvancesAllowed: true, cashAdvancesOn: true } })
    if (!company) throw new Error("CASH_ACCOUNT_NOT_FOUND")
    if (!cashAdvancesInUse(company)) throw new Error("CASH_ADVANCES_OFF")
}

async function sourceWhere(db: Transaction, user: Actor, companyId: string): Promise<Prisma.CashAccountWhereInput | null> {
    if (!can(user, "cash_accounts.use", { companyId })) return null
    if (user.role === "SUPER_ADMIN") return { companyId }
    if (!user.id) return null
    // An account assignment and the role's permission are read from the
    // live role, so revoking either takes effect even on an old session.
    const accountUser = await db.user.findFirst({
        where: { id: user.id, companyId, assignedRole: { grants: { some: { permission: "cash_accounts.use" } } } },
        select: { roleId: true },
    })
    return accountUser?.roleId ? { companyId, roles: { some: { roleId: accountUser.roleId } } } : null
}

export const CashAccountService = {
    async sources(user: Actor, companyId: string) {
        const where = await sourceWhere(prisma, user, companyId)
        return where ? prisma.cashAccount.findMany({ where, select: { id: true, name: true, balance: true }, orderBy: { name: "asc" } }) : []
    },

    async fundingAccount(tx: Transaction, user: Actor, companyId: string, id: string) {
        const account = await lockCashAccount(tx, companyId, id)
        const scope = await sourceWhere(tx, user, companyId)
        if (!scope || !await tx.cashAccount.findFirst({ where: { ...scope, id }, select: { id: true } })) {
            throw new Error("CASH_ACCOUNT_NOT_FOUND")
        }
        return account
    },

    async read(user: Actor, companyId: string, selected: string | null, paging: Paging) {
        if (!canManage(user, companyId)) throw new Error("CASH_ACCOUNT_NOT_FOUND")
        await cashAccountCompany(companyId)
        const [accounts, roles, movements, total] = await Promise.all([
            prisma.cashAccount.findMany({
                where: { companyId }, orderBy: { name: "asc" },
                select: { ...accountFields, roles: { select: { roleId: true } }, movements: { select: lastMovement, orderBy: { sequence: "desc" }, take: 1 } },
            }),
            prisma.role.findMany({ where: { companyId }, select: { id: true, name: true, builtIn: true }, orderBy: { name: "asc" } }),
            selected ? prisma.cashAccountMovement.findMany({
                where: { accountId: selected, account: { companyId } }, include: { reversal: { select: { id: true } }, reverses: { select: { title: true } } },
                orderBy: { sequence: "desc" }, skip: paging.skip, take: paging.limit,
            }) : [],
            selected ? prisma.cashAccountMovement.count({ where: { accountId: selected, account: { companyId } } }) : 0,
        ])
        // An account's own page, for one that isn't this company's or is gone.
        if (selected && !accounts.some(account => account.id === selected)) throw new Error("CASH_ACCOUNT_NOT_FOUND")
        const arabic = await arabicNames(prisma, companyId, [
            ...movements.flatMap(m => [m.recorderId, m.recipientId]), ...accounts.flatMap(a => a.movements.map(m => m.recipientId)),
        ])
        const last = accounts.map(({ movements: [newest], ...account }) => ({
            ...account, last: newest ? { ...newest, recipientNameAr: arabic.get(newest.recipientId ?? "") ?? null } : null,
        }))
        return { accounts: last, roles, movements: movements.map(m => ({
            ...m, recorderNameAr: arabic.get(m.recorderId) ?? null, recipientNameAr: arabic.get(m.recipientId ?? "") ?? null,
        })), pages: Math.ceil(total / paging.limit) }
    },

    async manage(session: Session, companyId: string, input: Exclude<CashAccountAction, { action: "reverse" }>) {
        const user = session.user
        if (!canManage(user, companyId)) throw new Error("CASH_ACCOUNT_NOT_FOUND")
        await assertStepUp(session, "cash_accounts.manage")
        return prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
            await cashAccountCompany(companyId, tx)
            if ("requestId" in input) {
                await lockCashRequest(tx, input.requestId)
                const existing = await tx.cashAccountMovement.findUnique({
                    where: { id: input.requestId }, include: { account: { select: accountFields } },
                })
                if (existing) {
                    const same = existing.account.companyId === companyId && existing.recorderId === user.id &&
                        (input.action === "create"
                            ? existing.kind === "OPENING" && existing.account.name === input.name && Number(existing.amount) === input.opening
                            : existing.accountId === input.accountId && existing.title === input.title && Number(existing.amount) === input.amount &&
                                existing.kind === (input.action === "topUp" ? "TOP_UP" : "ADJUSTMENT"))
                    if (!same) throw new Error("CASH_ACCOUNT_REQUEST_REUSED")
                    return existing.account
                }
            }
            if (input.action === "create") {
                await lockCashRequest(tx, `account-name:${companyId}:${input.name}`)
                const roleIds = await companyRoles(tx, companyId, input.roleIds)
                if (await tx.cashAccount.findUnique({ where: { companyId_name: { companyId, name: input.name } }, select: { id: true } })) {
                    throw new Error("CASH_ACCOUNT_NAME_TAKEN")
                }
                const account = await tx.cashAccount.create({ data: { companyId, name: input.name,
                    roles: { createMany: { data: roleIds.map(roleId => ({ roleId })) } } }, select: accountFields })
                const opened = await postCashMovement(tx, account, user, { id: input.requestId, kind: "OPENING", title: input.name, amount: input.opening })
                await AuditLogService.log("OPEN_CASH_ACCOUNT", "CASH_ACCOUNT", account.id, {
                    tx, companyId, ...auditIds(user),
                    ...changesOf(null, { name: input.name, balance: opened.balance.toFixed(2), roleIds }),
                    links: [{ type: "CASH_ACCOUNT_MOVEMENT", id: input.requestId }],
                })
                return opened
            }

            const account = await lockCashAccount(tx, companyId, input.accountId)
            if (input.action === "access") {
                const roleIds = await companyRoles(tx, companyId, input.roleIds)
                await tx.cashAccountRole.deleteMany({ where: { accountId: account.id } })
                await tx.cashAccountRole.createMany({ data: roleIds.map(roleId => ({ roleId, accountId: account.id })) })
                await tx.auditLog.create({ data: {
                    action: "CASH_ACCOUNT_ACCESS", entityType: "CASH_ACCOUNT", entityId: account.id, companyId,
                    ...(user.role === "SUPER_ADMIN" ? { superAdminId: user.id } : { userId: user.id }),
                    details: { companyId, roleIds },
                } })
                await tx.$queryRaw`SELECT live_company_signal('advances', ARRAY[${companyId}]::text[])::text`
                return account
            }
            const changed = await postCashMovement(tx, account, user, {
                id: input.requestId, kind: input.action === "topUp" ? "TOP_UP" : "ADJUSTMENT", title: input.title, amount: input.amount,
            })
            await AuditLogService.log(input.action === "topUp" ? "TOP_UP_CASH_ACCOUNT" : "ADJUST_CASH_ACCOUNT", "CASH_ACCOUNT", account.id, {
                tx, companyId, ...auditIds(user),
                ...changesOf({ balance: account.balance.toFixed(2) }, { balance: changed.balance.toFixed(2) }),
                details: { name: account.name, title: input.title, amount: input.amount.toFixed(2) },
                links: [{ type: "CASH_ACCOUNT_MOVEMENT", id: input.requestId }],
            })
            return changed
        })
    },
}

async function companyRoles(tx: Transaction, companyId: string, requested: string[]) {
    const ids = [...new Set(requested)]
    const count = await tx.role.count({ where: { companyId, id: { in: ids } } })
    if (count !== ids.length) throw new Error("CASH_ACCOUNT_ROLE_INVALID")
    return ids
}

/** The caller holds the account row. Record the new balance and ledger entry in its transaction. */
export async function postCashMovement(tx: Transaction, account: AccountScope, recorder: Recorder,
    data: Pick<Prisma.CashAccountMovementUncheckedCreateInput, "id" | "kind" | "title" | "custodyEntryId" | "recipientId" | "recipientName" | "reversesId"> & { amount: number }) {
    const changed = await tx.cashAccount.update({ where: { id: account.id }, data: { balance: { increment: data.amount } }, select: accountFields })
    await tx.cashAccountMovement.create({ data: { ...data, accountId: account.id,
        createdAt: new Date(), balanceAfter: changed.balance, recorderId: recorder.id, recorderName: recorder.name ?? null } })
    return changed
}
