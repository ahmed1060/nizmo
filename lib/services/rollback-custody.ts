import type { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { CASH_ACCOUNT_TITLE_MAX } from "@/lib/cash-accounts"
import { canTakeBack, cashAdvancesInUse, type AdvanceFor } from "@/lib/cash-advances"
import { nameInArabic, personName } from "@/lib/names"
import { APPROVED_STATUSES } from "@/lib/rating"
import type { RollbackClosed, RollbackWill } from "@/lib/rollback"
import { cents } from "@/lib/task-costs"
import { AuditLogService } from "./audit-log.service"
import { closed, dayOf, detailsOf, type Db, type Entry, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back custody given, returned, corrected, settled or moved to the
 * running balance, and what was added to a cash account or adjusted on it
 * (LATER_CHANGES_PLAN.md §7.66): each by a movement the other way, on today,
 * with the reason as its note. No movement is ever changed or deleted.
 */

const COMPANY = { select: { cashAdvancesAllowed: true, cashAdvancesOn: true, cashAdvancesForPurposes: true } } as const
const PERSON = { id: true, companyId: true, status: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const ENTRY = {
    id: true, companyId: true, userId: true, kind: true, amount: true, date: true, createdAt: true, note: true, forTaskId: true, forClientId: true,
    recordedById: true, fundingSource: true, fundingReversedAt: true, company: COMPANY, user: { select: PERSON },
} as const
const MOVEMENT = { id: true, accountId: true, custodyEntryId: true, recipientId: true, recipientName: true, reversal: { select: { id: true } } } as const
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>
type Given = Prisma.CashAdvanceEntryGetPayload<{ select: typeof ENTRY }>
type Movement = Prisma.CashAccountMovementGetPayload<{ select: typeof MOVEMENT }>

const RUNNING: AdvanceFor = { taskId: null, clientId: null }
const isRunning = (part: AdvanceFor) => !part.taskId && !part.clientId
/** Whoever holds no custody any more: their contract ended, they were deleted, or they moved to another company. */
export const leftCompany = (person: { status: string; companyId: string | null }, companyId: string) => person.companyId !== companyId || person.status === "ARCHIVED" || person.status === "DELETED"

/** What people hold for each task and client, and as running custody. */
async function balances(db: Db, userIds: string[]) {
    const sums = userIds.length ? await db.cashAdvanceEntry.groupBy({
        by: ["companyId", "userId", "forTaskId", "forClientId"], where: { userId: { in: userIds } }, _sum: { amount: true },
    }) : []
    const of = (companyId: string, userId: string) => sums.filter(s => s.companyId === companyId && s.userId === userId)
    const add = (rows: typeof sums) => cents(rows.reduce((sum, s) => sum + Number(s._sum.amount ?? 0), 0))
    return {
        on: (companyId: string, userId: string, part: AdvanceFor) => add(of(companyId, userId).filter(s => s.forTaskId === part.taskId && s.forClientId === part.clientId)),
        all: (companyId: string, userId: string) => add(of(companyId, userId)),
    }
}
type Balances = Awaited<ReturnType<typeof balances>>

/** Whether they still hold this much of it: on what it was for first, then as running custody, but for what the company owed them already as it was recorded. */
const holds = (held: Balances, companyId: string, userId: string, part: AdvanceFor, amount: number, owed = 0) => {
    const running = held.on(companyId, userId, RUNNING)
    return isRunning(part) ? canTakeBack(running, amount, owed) : canTakeBack(running, cents(amount - Math.max(0, held.on(companyId, userId, part))))
}

/** Of these tasks and clients, those custody may still be held for: the task isn't decided, the client isn't archived. */
async function openParts(db: Db, parts: AdvanceFor[]) {
    const taskIds = parts.flatMap(p => p.taskId ?? []), clientIds = parts.flatMap(p => p.clientId ?? [])
    const [tasks, clients] = await Promise.all([
        taskIds.length ? db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, assignees: { select: { id: true } } } }) : [],
        clientIds.length ? db.client.findMany({ where: { id: { in: clientIds }, archivedAt: null }, select: { id: true } }) : [],
    ])
    return (part: AdvanceFor, userId: string, company: { cashAdvancesForPurposes: boolean } | null) => isRunning(part) || !!company?.cashAdvancesForPurposes && (part.taskId
        ? tasks.some(t => t.id === part.taskId && t.assignees.some(a => a.id === userId) && !(APPROVED_STATUSES as readonly string[]).includes(t.status))
        : clients.some(c => c.id === part.clientId))
}

const namesOf = (person: Person) => ({ name: personName(person, "en"), nameAr: nameInArabic(person) })

type CustodyRow = {
    entry: Given; part: AdvanceFor; amount: number
    /** Given from a cash account, or from the giver's own custody: where it goes back to. */
    movement: Movement | null; giver: Person | null
    /** Everyone's balance as it's read, for the entry. */
    before: number
}
type CustodyAction = "GIVE_CASH_ADVANCE" | "RETURN_CASH_ADVANCE" | "CORRECT_CASH_ADVANCE" | "SETTLE_CASH_ADVANCE"

const entryIdOf = (entry: Entry): string | null => {
    const id = detailsOf(entry).entryId
    return typeof id === "string" && id ? id : null
}

/** One custody entry's opposite. A final settlement's own isn't here: ending a contract isn't rolled back. */
export const CUSTODY: RollbackKind<CustodyRow> = {
    actions: ["GIVE_CASH_ADVANCE", "RETURN_CASH_ADVANCE", "CORRECT_CASH_ADVANCE", "SETTLE_CASH_ADVANCE"],
    offered: entry => !!entryIdOf(entry) && !detailsOf(entry).settlementId,
    async read(db, entries) {
        const ids = [...new Set(entries.flatMap(e => entryIdOf(e) ?? []))]
        const [rows, movements] = await Promise.all([
            db.cashAdvanceEntry.findMany({ where: { id: { in: ids } }, select: ENTRY }),
            db.cashAccountMovement.findMany({ where: { custodyEntryId: { in: ids } }, select: MOVEMENT }),
        ])
        const partOf = (row: Given): AdvanceFor => ({ taskId: row.forTaskId, clientId: row.forClientId })
        const movementOf = new Map(movements.map(m => [m.custodyEntryId, m]))
        // Given from someone's own custody, by whoever recorded it.
        const byGiver = (row: Given) => row.kind === "GIVEN" && !!row.fundingSource && !movementOf.has(row.id)
        const giverIds = [...new Set(rows.filter(byGiver).map(r => r.recordedById))]
        const [givers, held, open] = await Promise.all([
            giverIds.length ? db.user.findMany({ where: { id: { in: giverIds } }, select: PERSON }) : [],
            balances(db, [...new Set(rows.map(r => r.userId))]),
            openParts(db, rows.map(partOf)),
        ])
        // Asked only for one they no longer hold in full: what the company owed them as it was recorded.
        const { owedAt } = await import("./cash-advance.service")
        const owed = new Map(await Promise.all(rows
            .filter(r => isRunning(partOf(r)) && r.kind !== "SETTLED" && Number(r.amount) > 0 && !holds(held, r.companyId, r.userId, RUNNING, Number(r.amount)))
            .map(async r => [r.id, await owedAt(db, r.companyId, r.userId, r.createdAt)] as const)))
        const byId = new Map(rows.map(r => [r.id, r])), giverOf = new Map(givers.map(g => [g.id, g]))
        return entry => {
            const row = byId.get(entryIdOf(entry) ?? "")
            if (!row || row.userId !== entry.entityId) return closed("GONE")
            const amount = Number(row.amount), movement = movementOf.get(row.id) ?? null, giver = byGiver(row) ? giverOf.get(row.recordedById) ?? null : null
            const { companyId, userId } = row
            // Put back, it's on what it was for while that's still open, and otherwise on their running balance.
            const part = amount < 0 && !open(partOf(row), userId, row.company) ? RUNNING : partOf(row)
            const why: RollbackClosed | null = !cashAdvancesInUse(row.company) ? "CUSTODY_OFF"
                : row.fundingReversedAt || movement?.reversal ? "CHANGED"
                    : leftCompany(row.user, companyId) || (byGiver(row) && (!giver || leftCompany(giver, companyId))) ? "LEFT"
                        // A settled negative balance goes back below zero; nothing else does.
                        : amount > 0 && row.kind !== "SETTLED" && !holds(held, companyId, userId, part, amount, owed.get(row.id)) ? "SPENT" : null
            return {
                why, row: { entry: row, part, amount, movement, giver, before: held.all(companyId, userId) },
                item: { seenAt: row.id, will: entry.action as CustodyAction, purpose: row.note, amount: Math.abs(amount).toFixed(2), date: dayOf(row.date), ...namesOf(row.user) },
            }
        }
    },
    lock: async (tx, _entry, { entry, movement, giver }) => {
        const { holdCustody } = await import("./cash-advance.service")
        await holdCustody(tx, { companyId: entry.companyId, parts: [{ taskId: entry.forTaskId, clientId: entry.forClientId }], accountId: movement?.accountId, people: [entry.userId, ...(giver ? [giver.id] : [])] })
    },
    async undo(entry, { entry: row, part, amount, movement, giver, before }, { by, reason, name }) {
        const { takeBack, todayIn } = await import("./cash-advance.service")
        const { companyId, userId } = row, { tx } = by
        const correction = {
            companyId, kind: "CORRECTION" as const, date: new Date(`${await todayIn(companyId, tx)}T00:00:00Z`), note: reason,
            recordedById: by.superAdminId, recordedByName: name || null,
        }
        if (amount > 0 && row.kind !== "SETTLED") {
            if (!await takeBack(tx, { ...correction, userId, fundingSource: row.fundingSource }, part, amount, row.createdAt)) throw new Error("ROLLBACK_SPENT")
        } else await tx.cashAdvanceEntry.create({ data: { ...correction, userId, amount: -amount, forTaskId: part.taskId, forClientId: part.clientId } })
        if (row.kind === "GIVEN") {
            await tx.cashAdvanceEntry.update({ where: { id: row.id }, data: { fundingReversedAt: new Date() } })
            if (giver) await tx.cashAdvanceEntry.create({ data: { ...correction, userId: giver.id, amount } })
            if (movement) {
                const { lockCashAccount, postCashMovement } = await import("./cash-account.service")
                await postCashMovement(tx, await lockCashAccount(tx, companyId, movement.accountId), { id: by.superAdminId, name }, {
                    kind: "REVERSAL", title: reason.slice(0, CASH_ACCOUNT_TITLE_MAX), amount, reversesId: movement.id,
                    recipientId: movement.recipientId, recipientName: movement.recipientName,
                })
            }
        }
        await AuditLogService.log("ROLL_BACK", "USER", userId, {
            ...by, ...changesOf({ balance: before.toFixed(2) }, { balance: cents(before - amount).toFixed(2) }),
            details: {
                companyId, amount: Math.abs(amount).toFixed(2), ...(part.taskId && { forTaskId: part.taskId }), ...(part.clientId && { forClientId: part.clientId }),
                ...(movement && { accountId: movement.accountId }), rolledBack: entry.action, reason,
            },
        })
    },
}

type Moved = { person: Person; companyId: string; part: AdvanceFor; amount: number }

const movedOf = (entry: Entry): { part: AdvanceFor; amount: number } | null => {
    const { amount, because, forTaskId, forClientId } = detailsOf(entry)
    const part = { taskId: typeof forTaskId === "string" ? forTaskId : null, clientId: typeof forClientId === "string" ? forClientId : null }
    return because === "BY_HAND" && typeof amount === "number" && amount > 0 && !isRunning(part) ? { part, amount } : null
}

/** Moved to the running balance by hand, it goes back to the task or the client it was for. Moved as a task was decided or a client archived, it isn't an act of its own. */
export const MOVED: RollbackKind<Moved> = {
    actions: ["MOVE_CASH_ADVANCE"],
    offered: entry => !!movedOf(entry),
    async read(db, entries) {
        const userIds = [...new Set(entries.map(e => e.entityId))]
        const [people, held, open] = await Promise.all([
            db.user.findMany({ where: { id: { in: userIds } }, select: { ...PERSON, company: COMPANY } }),
            balances(db, userIds),
            openParts(db, entries.flatMap(e => movedOf(e)?.part ?? [])),
        ])
        const byId = new Map(people.map(p => [p.id, p]))
        return entry => {
            const person = byId.get(entry.entityId), moved = movedOf(entry)
            if (!person?.companyId || !moved) return closed("GONE")
            const { companyId, company } = person, { part, amount } = moved
            const why: RollbackClosed | null = !cashAdvancesInUse(company) ? "CUSTODY_OFF" : leftCompany(person, companyId) ? "LEFT"
                : !open(part, person.id, company) ? "CHANGED" : held.on(companyId, person.id, RUNNING) < amount ? "SPENT" : null
            return {
                why, row: { person, companyId, part, amount },
                item: { seenAt: entry.id, will: "MOVE_CASH_ADVANCE", amount: amount.toFixed(2), ...namesOf(person) },
            }
        }
    },
    lock: async (tx, _entry, { companyId, part, person }) => {
        const { holdCustody } = await import("./cash-advance.service")
        await holdCustody(tx, { companyId, parts: [part], people: [person.id] })
    },
    async undo(entry, { person, companyId, part, amount }, { by, reason, name }) {
        const { todayIn } = await import("./cash-advance.service")
        const correction = {
            companyId, userId: person.id, kind: "CORRECTION" as const, date: new Date(`${await todayIn(companyId, by.tx)}T00:00:00Z`), note: reason,
            recordedById: by.superAdminId, recordedByName: name || null,
        }
        await by.tx.cashAdvanceEntry.createMany({ data: [{ ...correction, amount: -amount }, { ...correction, amount, forTaskId: part.taskId, forClientId: part.clientId }] })
        await AuditLogService.log("ROLL_BACK", "USER", person.id, {
            ...by,
            details: { companyId, amount: amount.toFixed(2), ...(part.taskId && { forTaskId: part.taskId }), ...(part.clientId && { forClientId: part.clientId }), rolledBack: entry.action, reason },
        })
    },
}

const ADDED = { id: true, accountId: true, title: true, amount: true, createdAt: true, reversal: { select: { id: true } }, account: { select: { id: true, name: true, companyId: true, company: COMPANY } } } as const
type Added = Prisma.CashAccountMovementGetPayload<{ select: typeof ADDED }>

const movementIdOf = (entry: Entry): string | null => {
    const links = Array.isArray(entry.links) ? entry.links as { type?: unknown; id?: unknown }[] : []
    const id = links.find(link => link?.type === "CASH_ACCOUNT_MOVEMENT")?.id
    return typeof id === "string" ? id : null
}

/** What was added to a cash account, or its adjustment, taken off it again. */
export const ACCOUNTS: RollbackKind<Added> = {
    actions: ["TOP_UP_CASH_ACCOUNT", "ADJUST_CASH_ACCOUNT"],
    offered: entry => !!movementIdOf(entry),
    async read(db, entries) {
        const rows = await db.cashAccountMovement.findMany({ where: { id: { in: [...new Set(entries.flatMap(e => movementIdOf(e) ?? []))] } }, select: ADDED })
        const byId = new Map(rows.map(m => [m.id, m]))
        return entry => {
            const row = byId.get(movementIdOf(entry) ?? "")
            if (!row || row.accountId !== entry.entityId) return closed("GONE")
            return {
                row, why: row.reversal ? "CHANGED" : cashAdvancesInUse(row.account.company) ? null : "CUSTODY_OFF",
                item: { seenAt: row.id, will: entry.action as RollbackWill, purpose: row.title, amount: row.amount.toFixed(2), date: dayOf(row.createdAt), name: row.account.name },
            }
        }
    },
    lock: async (tx, _entry, { account }) => {
        const { holdCustody } = await import("./cash-advance.service")
        await holdCustody(tx, { companyId: account.companyId, parts: [], accountId: account.id, people: [] })
    },
    async undo(entry, row, { by, reason, name }) {
        const { lockCashAccount, postCashMovement } = await import("./cash-account.service")
        const account = await lockCashAccount(by.tx, row.account.companyId, row.accountId), amount = -Number(row.amount)
        // The database keeps Reversal for money coming back to an account.
        const changed = await postCashMovement(by.tx, account, { id: by.superAdminId, name }, {
            kind: amount > 0 ? "REVERSAL" : "ADJUSTMENT", title: reason.slice(0, CASH_ACCOUNT_TITLE_MAX), amount, reversesId: row.id,
        })
        await AuditLogService.log("ROLL_BACK", "CASH_ACCOUNT", account.id, {
            ...by, ...changesOf({ balance: account.balance.toFixed(2) }, { balance: changed.balance.toFixed(2) }),
            details: { companyId: account.companyId, name: account.name, title: row.title, amount: row.amount.toFixed(2), rolledBack: entry.action, reason },
        })
    },
}
