import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import type { Session } from "next-auth"
import { prisma } from "@/lib/prisma"
import { can, grantFor, type Actor } from "@/lib/permissions/can"
import { teamMemberWhere } from "@/lib/team-scope"
import { assertStepUp } from "@/lib/step-up"
import { cents } from "@/lib/task-costs"
import { nameInArabic } from "@/lib/names"
import { arabicNames, arabicOfNames } from "@/lib/names/arabic"
import { calendarDateStr } from "@/lib/time"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { uploadedHere } from "@/lib/services/cost-receipts"
import type { Paging } from "@/lib/pagination"
import { owedTo } from "@/lib/services/costs-query"
import { transferPlan } from "@/lib/cash-advance-transfer"
import { companyHasModule } from "@/lib/services/company-package"
import { custodyFunding } from "@/lib/cash-accounts"
import { holdersOf } from "@/lib/permissions/holders"
import { seenClients, seesClient } from "@/lib/services/client-visibility"
import { changesOf } from "@/lib/audit-changes"
import { AuditLogService } from "./audit-log.service"
import { leftCompany } from "./rollback-custody"
import { CashAccountService, lockCashAccount, lockCashRequest, postCashMovement } from "./cash-account.service"
import {
    CASH_ADVANCE_NOTE_MAX, HANDOVER_FOLDER, RECORDED_KINDS, canTakeBack, cashAdvancesInUse, dayOf, forOf, owedAsGiven, owedFromEntries, recordedBalanceAfter, signedAmount, type AdvanceFor, type RecordedKind,
} from "@/lib/cash-advances"

/**
 * Cash advances (CLIENTS_PLAN.md §7): money a company gives an employee up
 * front, to pay task costs from. Every movement is an entry, never edited,
 * and a balance is always the sum of its person's entries (§7.4).
 *
 * Each entry is for one task or one client, or neither (§7.9): what's held
 * for each is that part's entries' sum, never below zero, and the running
 * balance is what's for neither. A balance is all of it.
 */

/** A task decided: an advance isn't given for it any more (§7.9). */
const DECIDED = ["APPROVED", "AWAITING_RATING", "COMPLETED"] as const

/** Whose contract has ended: they hold no advance money, so what comes back to them is a debt (§7.3). */
const GONE = "ARCHIVED"

/** A debt's source when it's what someone still held on leaving (§7.3). */
export const CASH_ADVANCE_DEBT = "CASH_ADVANCE"

/** At work: not suspended, deleted or gone, so an advance may be given (§7.4). */
const AT_WORK = ["ACTIVE", "OFFLINE"] as const
/** Not suspended, deleted or gone: may be given an advance (§7.3). */
const atWork = (person: { status: string } | undefined) => !!person && (AT_WORK as readonly string[]).includes(person.status)

type Db = Prisma.TransactionClient | typeof prisma

/** What a cost takes from one part of its author's advance (§7.9): its task's money, its client's, or the running balance. */
export type SpentPart = AdvanceFor & { amount: number }

/** What a cost took from its author's advance, all parts together: its From advance. */
export function spentTotal(parts: readonly SpentPart[]): number {
    return cents(parts.reduce((sum, p) => sum + p.amount, 0))
}

/** The Cash advances tab's filters (§7.5, §7.8). */
export type CashAdvanceFilters = {
    /** A Super Admin's chosen company: they pick one first. */
    companyId?: string
    search?: string
    /** Only those holding an advance. */
    holding?: boolean
}

/** What a person records (§7.3, §7.4), as sent. */
export type CashAdvanceInput = {
    kind?: unknown; amount?: unknown; date?: unknown; note?: unknown; photoUrl?: unknown
    forTaskId?: unknown; forClientId?: unknown; seenBalance?: unknown; settlementId?: unknown
    accountId?: unknown; transferTitle?: unknown; requestId?: unknown; sourceBalance?: unknown
}

// In Arabic too, for the page's language (LATER_CHANGES_PLAN.md §3.1, 8m).
const PERSON = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, companyId: true, teamLeaderId: true, role: true } satisfies Prisma.UserSelect

const RUNNING = { taskId: null, clientId: null }

const ENTRY = {
    id: true, kind: true, amount: true, date: true, note: true, photoUrl: true, confirmedAt: true, recordedByName: true, createdAt: true,
    // Passed on with a transfer: who it came from, or went to (§7.9, 7h).
    counterpartName: true, fundingSource: true, transferTitle: true, fundingReversedAt: true,
    // A Spent one's task, while it's there (§7.4).
    task: { select: { id: true, title: true } },
    // A Spent one's expense, paid back from custody (LATER_CHANGES_PLAN.md §7.25, 25b-1).
    expense: { select: { id: true, purpose: true } },
    // What the money is for, while it's there (§7.9).
    forTask: { select: { id: true, title: true } },
    forClient: { select: { id: true, name: true, nameAr: true } },
} satisfies Prisma.CashAdvanceEntrySelect

/**
 * Waiting for its receiver to confirm it (§7.3): an advance given, or money
 * passed to them with a task's transfer (§7.9, 7h). What follows a transfer
 * to the same person is confirmed as it's written: it was theirs already.
 */
const AWAITING = { kind: { in: ["GIVEN", "TRANSFERRED"] }, amount: { gt: 0 }, confirmedAt: null, fundingReversedAt: null } satisfies Prisma.CashAdvanceEntryWhereInput

/**
 * Whether a person's role has Hold custody (LATER_CHANGES_PLAN.md §7.51): read
 * from the live role, so taking it away counts at once, even on an old session.
 */
async function canHold(db: Db, userId: string, companyId: string): Promise<boolean> {
    return !!await db.user.findFirst({
        where: { id: userId, companyId, role: { not: "SUPER_ADMIN" }, ...holdersOf("cash_advances.hold") },
        select: { id: true },
    })
}

/** What the giver holds as running custody, to give from: only if their role has Hold custody (§7.51). */
async function canGiveOwn(db: Db, user: Actor & { id: string }, companyId: string): Promise<number | null> {
    if (user.role === "SUPER_ADMIN" || !await canHold(db, user.id, companyId)) return null
    return partOf(db, companyId, user.id, RUNNING)
}

function nameOf(person: { firstName: string; lastName: string }) {
    return `${person.firstName} ${person.lastName}`.trim()
}

/** Someone's names in both languages, or empty ones for no one found. */
function namesOf(person?: { firstName: string; lastName: string; firstNameAr?: string | null; lastNameAr?: string | null }) {
    return { firstName: person?.firstName ?? "", lastName: person?.lastName ?? "", firstNameAr: person?.firstNameAr ?? null, lastNameAr: person?.lastNameAr ?? null }
}

function entryOf(entry: Prisma.CashAdvanceEntryGetPayload<{ select: typeof ENTRY }>) {
    const amount = Number(entry.amount)
    return {
        ...entry, amount, date: entry.date.toISOString().slice(0, 10),
        // Taken from a task or a client since deleted (§7.9, 7g): a Moved
        // entry is always taken from one, so one taken from neither had it.
        partGone: entry.kind === "MOVED" && amount < 0 && !entry.forTask && !entry.forClient,
    }
}

/** Whether this company uses cash advances; refused as not otherwise (§7.6). */
async function inUse(companyId: string, db: Db = prisma) {
    const company = await db.company.findUnique({ where: { id: companyId }, select: { cashAdvancesAllowed: true, cashAdvancesOn: true } })
    if (!company) throw new Error("CASH_ADVANCE_NOT_FOUND")
    if (!cashAdvancesInUse(company)) throw new Error("CASH_ADVANCES_OFF")
}

/** A person's balance, as their entries add up (§7.4). */
async function balanceOf(db: Db, companyId: string, userId: string): Promise<number> {
    const sum = await db.cashAdvanceEntry.aggregate({ where: { companyId, userId }, _sum: { amount: true } })
    return cents(Number(sum._sum.amount ?? 0))
}

/** What a person holds for one part of their advance: a task, a client, or neither, the running balance (§7.9). */
async function partOf(db: Db, companyId: string, userId: string, part: AdvanceFor): Promise<number> {
    const sum = await db.cashAdvanceEntry.aggregate({ where: { companyId, userId, forTaskId: part.taskId, forClientId: part.clientId }, _sum: { amount: true } })
    return cents(Number(sum._sum.amount ?? 0))
}

/**
 * What a person holds for each task and each client (§7.9), with its task's
 * title or its client's name: those holding anything, tasks before clients.
 */
async function heldFor(db: Db, companyId: string, userId: string) {
    const parts = await db.cashAdvanceEntry.groupBy({
        by: ["forTaskId", "forClientId"],
        where: { companyId, userId, OR: [{ forTaskId: { not: null } }, { forClientId: { not: null } }] },
        _sum: { amount: true },
    })
    const held = parts.map(p => ({ forTaskId: p.forTaskId, forClientId: p.forClientId, amount: cents(Number(p._sum.amount ?? 0)) })).filter(p => p.amount !== 0)
    if (!held.length) return []
    const [tasks, clients] = await Promise.all([
        db.task.findMany({ where: { id: { in: held.flatMap(p => p.forTaskId ? [p.forTaskId] : []) } }, select: { id: true, title: true } }),
        db.client.findMany({ where: { id: { in: held.flatMap(p => p.forClientId ? [p.forClientId] : []) } }, select: { id: true, name: true, nameAr: true } }),
    ])
    return held
        .map(p => ({
            forTask: p.forTaskId ? tasks.find(t => t.id === p.forTaskId) ?? null : null,
            forClient: p.forClientId ? clients.find(c => c.id === p.forClientId) ?? null : null,
            amount: p.amount,
            key: { taskId: p.forTaskId, clientId: p.forClientId },
        }))
        .sort((a, b) => Number(!!a.forClient) - Number(!!b.forClient) || (a.forTask?.title ?? a.forClient?.name ?? "").localeCompare(b.forTask?.title ?? b.forClient?.name ?? ""))
}

/**
 * What each cost took from each part of its author's advance (§7.9), as its
 * Spent entries say, to put back as it's removed. Whatever of what it took
 * its entries don't name a part for is the running balance's: a cost from
 * before 7f took it from there.
 */
async function takenBy(db: Db, costs: readonly { id: string; part: number }[]): Promise<Map<string, SpentPart[]>> {
    const sums = await db.cashAdvanceEntry.groupBy({
        by: ["costId", "forTaskId", "forClientId"],
        where: { kind: "SPENT", costId: { in: costs.map(c => c.id) } },
        _sum: { amount: true },
    })
    return new Map(costs.map(c => {
        const parts: SpentPart[] = sums
            .filter(s => s.costId === c.id && Number(s._sum.amount ?? 0) < 0 && (s.forTaskId || s.forClientId))
            .map(s => ({ taskId: s.forTaskId, clientId: s.forClientId, amount: cents(-Number(s._sum.amount ?? 0)) }))
        const rest = cents(c.part - parts.reduce((sum, p) => sum + p.amount, 0))
        return [c.id, rest > 0 ? [...parts, { taskId: null, clientId: null, amount: rest }] : parts]
    }))
}

/**
 * Each person's balance in a company, what of it is awaiting their
 * confirmation, and the day of their last movement: those with entries only.
 */
async function balancesIn(companyId: string) {
    const [sums, awaiting, running] = await Promise.all([
        prisma.cashAdvanceEntry.groupBy({ by: ["userId"], where: { companyId }, _sum: { amount: true }, _max: { date: true } }),
        prisma.cashAdvanceEntry.groupBy({ by: ["userId"], where: { companyId, ...AWAITING }, _sum: { amount: true } }),
        prisma.cashAdvanceEntry.groupBy({ by: ["userId"], where: { companyId, forTaskId: null, forClientId: null }, _sum: { amount: true } }),
    ])
    const waiting = new Map(awaiting.map(a => [a.userId, cents(Number(a._sum.amount ?? 0))]))
    const free = new Map(running.map(r => [r.userId, cents(Number(r._sum.amount ?? 0))]))
    return new Map(sums.map(s => {
        const balance = cents(Number(s._sum.amount ?? 0))
        return [s.userId, {
            balance,
            running: free.get(s.userId) ?? 0,
            // What of it is for a task or a client (§7.9).
            earmarked: cents(balance - (free.get(s.userId) ?? 0)),
            awaiting: waiting.get(s.userId) ?? 0,
            lastDate: s._max.date ? s._max.date.toISOString().slice(0, 10) : null,
        }]
    }))
}

/**
 * Today, where the company is: the last day an entry may be recorded on.
 * Inside a transaction, read through it: one waiting for a connection the
 * others hold, while they wait on its hold on an advance, never gets one.
 */
export async function todayIn(companyId: string, db: Db = prisma): Promise<string> {
    return calendarDateStr(new Date(), await filterTimeZone(companyId, db))
}

/** Why what's held for a task or a client moved to the running balance (§7.9, 7g), as the audit log says. */
export type MovedBecause = "TASK_APPROVED" | "TASK_PAID" | "TASK_DELETED" | "CLIENT_ARCHIVED" | "CLIENT_DELETED" | "BY_HAND" | "TAKEN_OFF"

/**
 * Holds the tasks and clients money is for (§7.9), before anyone's advance
 * is held: always tasks, then clients, then people, each in the order of
 * their ids. Deleting a task, and archiving or deleting a client, hold its
 * row first too, so one waits for the other rather than each waiting on the
 * other's hold.
 *
 * Held as their keys only, by default: that waits for a deletion or an
 * archive, never for an approval's update, which an ending contract, holding
 * the person's row, mustn't wait on while the approval waits for that row.
 * An advance given holds them whole ("SHARE"), so it also waits for an
 * approval, then finds the task decided, rather than being given for it
 * after its money has moved.
 */
async function holdParts(tx: Prisma.TransactionClient, parts: readonly AdvanceFor[], hold: "KEY SHARE" | "SHARE" = "KEY SHARE") {
    const tasks = [...new Set(parts.flatMap(p => p.taskId ? [p.taskId] : []))].sort()
    const clients = [...new Set(parts.flatMap(p => p.clientId ? [p.clientId] : []))].sort()
    for (const id of tasks) {
        if (hold === "SHARE") await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR SHARE`
        else await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR KEY SHARE`
    }
    for (const id of clients) {
        if (hold === "SHARE") await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${id} FOR SHARE`
        else await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ${id} FOR KEY SHARE`
    }
}

/**
 * What rolling an act back on custody or a cash account holds before it
 * reads them (LATER_CHANGES_PLAN.md §7.66), in the order recording one takes
 * them: the company, what the money is for, the account, then whose it is.
 */
export async function holdCustody(tx: Prisma.TransactionClient, { companyId, parts, accountId, people }: { companyId: string; parts: readonly AdvanceFor[]; accountId?: string; people: readonly string[] }) {
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
    // Whole, as an advance given holds them: money may go back to a task as it's being approved.
    await holdParts(tx, parts, "SHARE")
    if (accountId) await lockCashAccount(tx, companyId, accountId)
    for (const id of [...new Set(people)].sort()) await CashAdvanceService.lockPerson(tx, id)
}

/**
 * Takes custody back from someone, by corrections: what's still held for what
 * it was for, then the rest from their running balance. False, with nothing
 * written, where they hold less: a balance below zero means the company owes
 * them (§7.42), which taking back must not invent. What it already `owed`
 * them as they were given it as running custody isn't invented: that comes
 * back. Under the hold on it.
 */
export async function takeBack(tx: Prisma.TransactionClient, correction: Omit<Prisma.CashAdvanceEntryUncheckedCreateInput, "amount" | "forTaskId" | "forClientId">, part: AdvanceFor, amount: number, owed = 0): Promise<boolean> {
    const { companyId, userId } = correction
    const held = part.taskId || part.clientId ? Math.max(0, await partOf(tx, companyId, userId, part)) : 0
    const earmarked = Math.min(amount, held), running = cents(amount - earmarked)
    if (running > 0 && !canTakeBack(await partOf(tx, companyId, userId, RUNNING), running, owed)) return false
    if (earmarked > 0) await tx.cashAdvanceEntry.create({ data: { ...correction, amount: -earmarked, forTaskId: part.taskId, forClientId: part.clientId } })
    if (running > 0) await tx.cashAdvanceEntry.create({ data: { ...correction, amount: -running } })
    return true
}

/** What the company owed someone as they were given this running custody: as its audit entry has it, or their entries once that's cleared. */
async function owedBefore(tx: Prisma.TransactionClient, given: { id: string; companyId: string; userId: string; createdAt: Date }): Promise<number> {
    const giving = await tx.auditLog.findFirst({
        where: { action: "GIVE_CASH_ADVANCE", entityId: given.userId, details: { path: ["entryId"], equals: given.id } }, select: { details: true },
    })
    if (giving) return owedAsGiven(giving.details as Record<string, unknown>)
    const others = await tx.cashAdvanceEntry.findMany({
        where: { companyId: given.companyId, userId: given.userId, forTaskId: null, forClientId: null, id: { not: given.id } }, select: { amount: true, createdAt: true },
    })
    return owedFromEntries(others.map(e => ({ amount: Number(e.amount), createdAt: e.createdAt })), given.createdAt)
}

/** Whoever moved it: a user, or a Super Admin. */
export type Mover = { id: string; name?: string | null; role?: string }

/**
 * Moves all one person holds for one task or one client to their running
 * balance (§7.9, 7g): a pair of Moved entries, taken from the one and added
 * to the other, on today where the company is, and a line in the audit log.
 * What it moved, or nothing where they hold none. Under the hold on their
 * advance.
 */
async function movedToRunning(tx: Prisma.TransactionClient, companyId: string, userId: string, part: AdvanceFor, because: MovedBecause, by: Mover): Promise<number> {
    const amount = await partOf(tx, companyId, userId, part)
    if (amount <= 0) return 0
    const date = new Date(`${await todayIn(companyId, tx)}T00:00:00Z`)
    const entry = { companyId, userId, kind: "MOVED" as const, date, recordedById: by.id, recordedByName: by.name ?? null }
    await tx.cashAdvanceEntry.createMany({
        data: [
            { ...entry, amount: -amount, forTaskId: part.taskId, forClientId: part.clientId },
            { ...entry, amount },
        ],
    })
    const superAdmin = by.role === "SUPER_ADMIN"
    await tx.auditLog.create({
        data: {
            action: "MOVE_CASH_ADVANCE", entityType: "USER", entityId: userId, companyId,
            userId: superAdmin ? null : by.id, superAdminId: superAdmin ? by.id : null,
            details: { amount, because, ...(part.taskId && { forTaskId: part.taskId }), ...(part.clientId && { forClientId: part.clientId }) },
        },
    })
    return amount
}

/** A name's words, each in the first or last name. */
function nameMatches(search: string): Prisma.UserWhereInput[] {
    return search.split(/\s+/).filter(Boolean).slice(0, 5).map(word => ({ OR: [
        { firstName: { contains: word, mode: "insensitive" } },
        { lastName: { contains: word, mode: "insensitive" } },
    ] }))
}

export class CashAdvanceService {
    /**
     * The Cash advances tab (§7.5): everyone at work in the company, and
     * anyone else still holding money, each with their balance, what's
     * awaiting confirmation and their last movement. Its totals are every
     * page's. With See cash advances for their team, their team and
     * themselves.
     */
    static async list(user: Actor & { id: string }, filters: CashAdvanceFilters, paging: Paging) {
        const companyId = user.role === "SUPER_ADMIN" ? filters.companyId || null : user.companyId ?? null
        if (!companyId) throw new Error("CASH_ADVANCE_COMPANY_REQUIRED")
        if (!can(user, "cash_advances.view")) throw new Error("CASH_ADVANCE_NOT_FOUND")
        await inUse(companyId)

        const balances = await balancesIn(companyId)
        const holders = [...balances].filter(([, b]) => b.earmarked > 0 || b.running > 0).map(([id]) => id)
        const unsettled = [...balances].filter(([, b]) => b.running < 0).map(([id]) => id)
        const AND: Prisma.UserWhereInput[] = [
            { companyId, role: { not: "SUPER_ADMIN" } },
            filters.holding ? { id: { in: holders } } : { OR: [{ status: { in: [...AT_WORK] } }, { id: { in: [...holders, ...unsettled] } }] },
        ]
        if (grantFor(user, "cash_advances.view") === "TEAM") AND.push(teamMemberWhere(user.id))
        if (filters.search) AND.push(...nameMatches(filters.search))
        const where = { AND }

        const [people, all] = await Promise.all([
            prisma.user.findMany({ where, select: PERSON, orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }], skip: paging.skip, take: paging.limit }),
            prisma.user.findMany({ where, select: { id: true } }),
        ])
        const of = (id: string) => balances.get(id) ?? { balance: 0, running: 0, earmarked: 0, awaiting: 0, lastDate: null }
        return {
            // The day an entry is recorded on as the form opens, and the last it may be: today where the company is.
            today: await todayIn(companyId),
            data: people.map(p => ({ id: p.id, name: nameOf(p), nameAr: nameInArabic(p), atWork: (AT_WORK as readonly string[]).includes(p.status), ...of(p.id) })),
            total: all.length,
            totalPages: Math.ceil(all.length / paging.limit),
            totals: {
                held: cents(all.reduce((sum, p) => sum + of(p.id).earmarked + Math.max(0, of(p.id).running), 0)),
                owed: cents(all.reduce((sum, p) => sum + Math.max(0, -of(p.id).running), 0)),
                awaiting: cents(all.reduce((sum, p) => sum + of(p.id).awaiting, 0)),
                holders: all.filter(p => of(p.id).earmarked > 0 || of(p.id).running > 0).length,
            },
        }
    }

    /**
     * One person's advance (§7.5): their balance and every entry, newest
     * first. Everyone sees their own, on My cash advance; anyone else's
     * takes See cash advances for them.
     */
    static async person(user: Actor & { id: string }, userId: string, paging: Paging) {
        const person = userId ? await prisma.user.findUnique({ where: { id: userId }, select: PERSON }) : null
        if (!person?.companyId || person.role === "SUPER_ADMIN") throw new Error("CASH_ADVANCE_NOT_FOUND")
        const target = { companyId: person.companyId, userId: person.id, teamLeaderId: person.teamLeaderId }
        if (person.id !== user.id && !can(user, "cash_advances.view", target)) throw new Error("CASH_ADVANCE_NOT_FOUND")
        await inUse(person.companyId)

        const where = { companyId: person.companyId, userId: person.id }
        const [entries, total, balance, running, held, awaiting] = await Promise.all([
            prisma.cashAdvanceEntry.findMany({ where, select: ENTRY, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: paging.skip, take: paging.limit }),
            prisma.cashAdvanceEntry.count({ where }),
            balanceOf(prisma, person.companyId, person.id),
            partOf(prisma, person.companyId, person.id, { taskId: null, clientId: null }),
            heldFor(prisma, person.companyId, person.id),
            prisma.cashAdvanceEntry.aggregate({ where: { ...where, ...AWAITING }, _sum: { amount: true } }),
        ])
        const recorders = new Map((await prisma.cashAdvanceEntry.findMany({
            where: { id: { in: entries.map(e => e.id) } }, select: { id: true, recordedById: true },
        })).map(e => [e.id, e.recordedById]))
        const arabic = await arabicNames(prisma, person.companyId, [...recorders.values()])
        // Whom it passed to or came from is kept by name alone, as is whoever gave from their own custody;
        // a cash account it came from has a title beside it, and one name.
        const giverOf = (e: (typeof entries)[number]) => (e.transferTitle ? null : e.fundingSource)
        const named = await arabicOfNames(prisma, person.companyId, entries.flatMap(e => [e.counterpartName, giverOf(e)]))
        return {
            today: await todayIn(person.companyId),
            person: { id: person.id, name: nameOf(person), nameAr: nameInArabic(person), atWork: (AT_WORK as readonly string[]).includes(person.status) },
            balance,
            // The running balance, and what of the rest is for each task and client (§7.9).
            running,
            held: held.map(({ forTask, forClient, amount }) => ({ forTask, forClient, amount })),
            awaiting: cents(Number(awaiting._sum.amount ?? 0)),
            // Who recorded each, in Arabic too, for an Arabic page.
            data: entries.map(e => ({
                ...entryOf(e), recordedByNameAr: arabic.get(recorders.get(e.id) ?? "") ?? null,
                counterpartNameAr: named.get(e.counterpartName ?? "") ?? null, fundingSourceAr: named.get(giverOf(e) ?? "") ?? null,
            })),
            total,
            totalPages: Math.ceil(total / paging.limit),
            // Nobody gives or settles their own (§7.8): can() refuses it.
            canGive: can(user, "cash_advances.give", target),
            // What they're owed, offered at hand-over (§7.3).
            owed: person.id !== user.id ? await owedTo(user, person.id, person.companyId) : null,
        }
    }

    /**
     * Give advance, Record return or Correction (§7.3, §7.4): an entry on
     * the person's advance. An advance is given only to someone at work; a
     * return is never more than the balance, and a correction never takes it
     * below zero. Moves money, so it asks for two-factor sign-in (§7.7).
     *
     * Each is on one part of the advance (§7.9): the running balance, or
     * what's for one task or one client. An advance for a task goes only to
     * someone on it, while it isn't decided; one for a client, while it isn't
     * archived. A return or a correction is on a part they hold money in, and
     * never takes that part below zero.
     */
    static async record(session: Session, userId: string, input: CashAdvanceInput) {
        await assertStepUp(session, "cash_advances.give")
        const kind = RECORDED_KINDS.includes(input.kind as RecordedKind) ? input.kind as RecordedKind : null
        if (!kind) throw new Error("CASH_ADVANCE_KIND_INVALID")
        const parsed = kind === "GIVEN" ? custodyFunding(input) : null
        if (parsed && !parsed.success) throw new Error("CASH_ACCOUNT_FUNDING_INVALID")
        const funding = parsed?.data
        const amount = signedAmount(kind, input.amount)
        if (amount === null) throw new Error("CASH_ADVANCE_AMOUNT_INVALID")
        const date = dayOf(input.date)
        if (!date) throw new Error("CASH_ADVANCE_DATE_INVALID")
        const note = typeof input.note === "string" && input.note.trim() ? input.note.trim() : null
        if (note && note.length > CASH_ADVANCE_NOTE_MAX) throw new Error("CASH_ADVANCE_NOTE_TOO_LONG")
        if (kind === "CORRECTION" && !note) throw new Error("CASH_ADVANCE_REASON_REQUIRED")
        const photoUrl = typeof input.photoUrl === "string" && input.photoUrl ? input.photoUrl : null
        if (input.photoUrl != null && input.photoUrl !== "" && (!photoUrl || kind !== "GIVEN")) throw new Error("CASH_ADVANCE_PHOTO_INVALID")
        const part = forOf(input)
        if (!part) throw new Error("CASH_ADVANCE_FOR_INVALID")
        const settlementId = typeof input.settlementId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.settlementId)
            ? input.settlementId : null
        if (kind === "SETTLED" && (part.taskId || part.clientId || !settlementId || typeof input.seenBalance !== "number")) {
            throw new Error("CASH_ADVANCE_SETTLEMENT_INVALID")
        }

        const person = userId ? await prisma.user.findUnique({ where: { id: userId }, select: PERSON }) : null
        if (!person?.companyId || person.role === "SUPER_ADMIN") throw new Error("CASH_ADVANCE_NOT_FOUND")
        const companyId = person.companyId
        // Another company's, and one's own, are none of theirs (§7.8).
        if (!can(session.user as Actor, "cash_advances.give", { companyId, userId: person.id, teamLeaderId: person.teamLeaderId })) throw new Error("CASH_ADVANCE_NOT_FOUND")
        if (kind === "GIVEN" && !(AT_WORK as readonly string[]).includes(person.status)) throw new Error("CASH_ADVANCE_NOT_AT_WORK")
        // Today or before, where the company is.
        if (date > await todayIn(companyId)) throw new Error("CASH_ADVANCE_DATE_INVALID")
        const superAdmin = session.user.role === "SUPER_ADMIN"
        if (funding && superAdmin && !funding.accountId) throw new Error("CASH_ACCOUNT_SOURCE_REQUIRED")
        const fundingKey = funding?.requestId ? `${companyId}:${session.user.id}:${funding.requestId}` : null
        const fundingSignature = fundingKey ? createHash("sha256").update(JSON.stringify([
            userId, amount, date, note, photoUrl, part, funding?.accountId ?? null, funding?.transferTitle ?? null,
        ])).digest("hex") : null
        if (photoUrl && !(await uploadedHere([photoUrl], companyId, superAdmin, HANDOVER_FOLDER))) throw new Error("CASH_ADVANCE_PHOTO_INVALID")

        try {
            return await prisma.$transaction(async tx => {
                // The company first, so its switch can't go off while this is
                // recorded (CashAdvanceService.assertNoneHeld); then the
                // person's balance, one entry at a time.
                await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
                await inUse(companyId, tx)
                if (fundingKey) {
                    await lockCashRequest(tx, fundingKey)
                    const existing = await tx.cashAdvanceEntry.findUnique({ where: { fundingKey },
                        select: { id: true, fundingSignature: true } })
                    if (existing) {
                        if (existing.fundingSignature !== fundingSignature) throw new Error("CASH_ACCOUNT_REQUEST_REUSED")
                        const entry = await tx.cashAdvanceEntry.findUniqueOrThrow({ where: { id: existing.id }, select: ENTRY })
                        return { entry: entryOf(entry), balance: await balanceOf(tx, companyId, person.id) }
                    }
                }
                // What it's for, before the person (holdParts): read below once
                // held. Given, it waits for an approval too, and finds it decided.
                await holdParts(tx, [part], kind === "GIVEN" ? "SHARE" : "KEY SHARE")
                const account = funding?.accountId
                    ? await CashAccountService.fundingAccount(tx, session.user as Actor, companyId, funding.accountId) : null
                const personal = !!funding && !account
                const people = personal ? [person.id, session.user.id].sort() : [person.id]
                for (const id of people) await CashAdvanceService.lockPerson(tx, id)
                const giver = { id: session.user.id, name: session.user.name }
                const sender = personal ? await tx.user.findFirst({
                    where: { id: giver.id, companyId, role: { not: "SUPER_ADMIN" }, status: { in: [...AT_WORK] } },
                    select: { firstName: true, lastName: true },
                }) : null
                if (personal && (!sender || !await canHold(tx, giver.id, companyId))) throw new Error("CASH_ACCOUNT_SOURCE_REQUIRED")
                // Only someone whose role has Hold custody is given it (§7.51).
                if (kind === "GIVEN" && !await canHold(tx, person.id, companyId)) throw new Error("CASH_ADVANCE_CANNOT_HOLD")
                const sourceBalance = account ? Number(account.balance) : personal ? await partOf(tx, companyId, giver.id, RUNNING) : null
                if (funding?.sourceBalance !== undefined && funding.sourceBalance !== sourceBalance) throw new Error("CASH_ACCOUNT_BALANCE_CHANGED")
                // Deleted for good while this waited: nothing is theirs any more.
                // And whether they're at work, or gone, as it is now: an ending
                // may have been recorded while this waited (§7.3).
                const now = await tx.user.findUnique({ where: { id: person.id }, select: { status: true, companyId: true, teamLeaderId: true } })
                if (!now || now.companyId !== companyId ||
                    !can(session.user as Actor, "cash_advances.give", { companyId, userId: person.id, teamLeaderId: now.teamLeaderId })) {
                    throw new Error("CASH_ADVANCE_NOT_FOUND")
                }
                if (kind === "GIVEN" && !(AT_WORK as readonly string[]).includes(now.status)) throw new Error("CASH_ADVANCE_NOT_AT_WORK")
                await CashAdvanceService.assertFor(tx, session.user as Actor, kind, companyId, person.id, part)
                const before = await partOf(tx, companyId, person.id, part)
                if (kind === "SETTLED" && settlementId) {
                    const existing = await tx.cashAdvanceEntry.findUnique({
                        where: { id: settlementId }, select: { ...ENTRY, companyId: true, userId: true },
                    })
                    if (existing) {
                        if (existing.companyId === companyId && existing.userId === person.id && existing.kind === "SETTLED" &&
                            Number(existing.amount) === amount && existing.date.toISOString().slice(0, 10) === date) {
                            return { entry: entryOf(existing), balance: await balanceOf(tx, companyId, person.id) }
                        }
                        throw new Error("CUSTODY_BALANCE_CHANGED")
                    }
                    if (before !== input.seenBalance) throw new Error("CUSTODY_BALANCE_CHANGED")
                }
                if (recordedBalanceAfter(kind, before, amount) === null) {
                    if (kind === "SETTLED") throw new Error("CASH_ADVANCE_SETTLEMENT_INVALID")
                    throw new Error(kind === "RETURNED" ? "CASH_ADVANCE_MORE_THAN_HELD" : "CASH_ADVANCE_BELOW_ZERO")
                }
                const after = cents(await balanceOf(tx, companyId, person.id) + amount)
                const entry = await tx.cashAdvanceEntry.create({
                    data: {
                        ...(kind === "SETTLED" && settlementId ? { id: settlementId } : {}),
                        companyId, userId: person.id, kind, amount, date: new Date(`${date}T00:00:00Z`), note, photoUrl,
                        forTaskId: part.taskId, forClientId: part.clientId,
                        recordedById: session.user.id, recordedByName: session.user.name ?? null,
                        fundingKey, fundingSignature, fundingSource: account?.name ?? (sender ? nameOf(sender) : null),
                        transferTitle: account ? funding?.transferTitle : null,
                    },
                    select: ENTRY,
                })
                if (account) {
                    await postCashMovement(tx, account, giver, { kind: "CUSTODY", title: funding!.transferTitle!, amount: -amount,
                        recipientId: person.id, recipientName: nameOf(person), custodyEntryId: entry.id })
                } else if (personal) {
                    await tx.cashAdvanceEntry.create({ data: {
                        companyId, userId: giver.id, kind: "TRANSFERRED", amount: -amount, date: entry.date,
                        recordedById: giver.id, recordedByName: giver.name, counterpartName: nameOf(person),
                    } })
                }
                await tx.auditLog.create({
                    data: {
                        action: { GIVEN: "GIVE_CASH_ADVANCE", RETURNED: "RETURN_CASH_ADVANCE", CORRECTION: "CORRECT_CASH_ADVANCE", SETTLED: "SETTLE_CASH_ADVANCE" }[kind],
                        entityType: "USER", entityId: person.id, companyId,
                        userId: superAdmin ? null : session.user.id, superAdminId: superAdmin ? session.user.id : null,
                        details: { entryId: entry.id, amount, date, balance: after, ...(account && { accountId: account.id }), ...(kind === "GIVEN" && before < 0 && { runningBefore: before }), ...(kind === "SETTLED" && { runningBefore: before, runningAfter: cents(before + amount) }), ...(note && { note }), ...(part.taskId && { forTaskId: part.taskId }), ...(part.clientId && { forClientId: part.clientId }) },
                    },
                })
                // Someone whose contract has ended holds nothing: a correction
                // finding they held more makes it a debt, as at their leaving
                // (§7.3). Where the package has no Payroll, it stays on theirs.
                if (kind !== "SETTLED" && now.status === GONE && after > 0) {
                    const debt = await CashAdvanceService.toDebt(tx, companyId, person.id, null, { dueDate: new Date(), by: { id: session.user.id, name: session.user.name } })
                    if (debt) return { entry: entryOf(entry), balance: 0 }
                }
                return { entry: entryOf(entry), balance: after }
            })
        } catch (error) {
            // A photo is on one advance only.
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("CASH_ADVANCE_PHOTO_INVALID")
            throw error
        }
    }

    /**
     * Confirm receipt (§7.3): the employee says they received an advance,
     * once, so there's no later dispute over whether it was handed over.
     * Their own only.
     */
    static async confirm(session: Session, entryId: string) {
        const entry = entryId ? await prisma.cashAdvanceEntry.findUnique({ where: { id: entryId }, select: { id: true, userId: true, companyId: true, kind: true, amount: true, confirmedAt: true, fundingReversedAt: true } }) : null
        // An advance given, or money passed to them with a transfer (§7.9, 7h).
        const confirmable = entry?.kind === "GIVEN" || (entry?.kind === "TRANSFERRED" && Number(entry.amount) > 0)
        if (!entry || entry.userId !== session.user.id || !confirmable || entry.fundingReversedAt) throw new Error("CASH_ADVANCE_NOT_FOUND")
        await inUse(entry.companyId)
        const confirmedAt = new Date()
        return prisma.$transaction(async tx => {
            const done = await tx.cashAdvanceEntry.updateMany({ where: { id: entry.id, confirmedAt: null, fundingReversedAt: null }, data: { confirmedAt } })
            if (done.count === 0) throw new Error("CASH_ADVANCE_ALREADY_CONFIRMED")
            await tx.auditLog.create({
                data: { action: "CONFIRM_CASH_ADVANCE", entityType: "USER", entityId: entry.userId, companyId: entry.companyId, userId: session.user.id, details: { entryId: entry.id, amount: Number(entry.amount) } },
            })
            return { id: entry.id, confirmedAt }
        })
    }

    /**
     * Whether this person's company uses cash advances, for the Costs page's
     * tab and the side bar's My cash advance. A Super Admin's tab asks them
     * to pick a company, so it's always there.
     */
    static async usedBy(user: Actor): Promise<boolean> {
        if (user.role === "SUPER_ADMIN") return true
        if (!user.companyId) return false
        return cashAdvancesInUse(await prisma.company.findUnique({ where: { id: user.companyId }, select: { cashAdvancesAllowed: true, cashAdvancesOn: true } }))
    }

    /**
     * Pays costs being added from their author's advance first (§7.2): each
     * the part the balance covers, in the order they're added, never more
     * than the cost. Only where the company uses cash advances, and only a
     * company person's: a Super Admin holds none. What each cost takes from
     * each part, which spent() then records once the costs are there. Holds
     * the company and the person's advance, as recording an entry does.
     *
     * The money for the cost's task goes first, then for its task's client,
     * then the running balance (§7.9): the narrowest first. Money for any
     * other task or client isn't touched.
     */
    static async spendFor(
        tx: Prisma.TransactionClient,
        author: { id: string; role?: string | null },
        companyId: string | null,
        amounts: readonly number[],
        on: { taskId: string; clientId: string | null },
    ): Promise<SpentPart[][]> {
        const none = amounts.map((): SpentPart[] => [])
        if (!companyId || author.role === "SUPER_ADMIN") return none
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
        const company = await tx.company.findUnique({ where: { id: companyId }, select: { cashAdvancesAllowed: true, cashAdvancesOn: true } })
        if (!cashAdvancesInUse(company)) return none
        const order: AdvanceFor[] = [
            { taskId: on.taskId, clientId: null },
            ...(on.clientId ? [{ taskId: null, clientId: on.clientId }] : []),
            { taskId: null, clientId: null },
        ]
        await holdParts(tx, order)
        await CashAdvanceService.lockPerson(tx, author.id)
        const left: number[] = []
        for (const part of order) left.push(Math.max(0, await partOf(tx, companyId, author.id, part)))
        return amounts.map(amount => {
            let due = cents(amount)
            const taken: SpentPart[] = []
            order.forEach((part, i) => {
                const take = cents(Math.min(left[i], due))
                if (take <= 0) return
                left[i] = cents(left[i] - take)
                due = cents(due - take)
                taken.push({ ...part, amount: take })
            })
            return taken
        })
    }

    /**
     * What a person holds for no task and no client, their running balance
     * (§7.9), which an expense may be paid back from (LATER_CHANGES_PLAN.md
     * §7.25, 25b): money held for a task or a client is for that one. Null
     * where the company doesn't use cash advances, or for a Super Admin.
     */
    static async runningForReimbursement(companyId: string, userId: string, db: Db = prisma): Promise<number | null> {
        const company = await db.company.findUnique({ where: { id: companyId }, select: { cashAdvancesAllowed: true, cashAdvancesOn: true } })
        if (!cashAdvancesInUse(company)) return null
        return partOf(db, companyId, userId, { taskId: null, clientId: null })
    }

    /**
     * Pays an expense back from its owner's running balance (§7.25, 25b), in
     * the expense's own transaction: holds the company and their advance as
     * spending for a cost does and records a Spent entry naming the expense.
     * A caller must confirm the current running balance to take it below zero.
     */
    static async spendOnExpense(
        tx: Prisma.TransactionClient,
        companyId: string,
        userId: string,
        amount: number,
        expenseId: string,
        by: Mover,
        seenRunning?: number,
    ) {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
        const company = await tx.company.findUnique({ where: { id: companyId }, select: { cashAdvancesAllowed: true, cashAdvancesOn: true } })
        if (!cashAdvancesInUse(company)) throw new Error("EXPENSE_CUSTODY_OFF")
        const running = { taskId: null, clientId: null }
        await holdParts(tx, [running])
        await CashAdvanceService.lockPerson(tx, userId)
        const before = await partOf(tx, companyId, userId, running)
        if (seenRunning !== undefined && seenRunning !== before) throw new Error("CUSTODY_BALANCE_CHANGED")
        if (seenRunning === undefined && cents(amount) > before) throw new Error("EXPENSE_CUSTODY_NOT_HELD")
        await tx.cashAdvanceEntry.create({
            data: {
                companyId, userId, kind: "SPENT", amount: cents(-amount), date: new Date(`${await todayIn(companyId, tx)}T00:00:00Z`),
                expenseId, forTaskId: null, forClientId: null, recordedById: by.id, recordedByName: by.name ?? null,
            },
        })
    }

    /**
     * Spent entries for costs paid from an advance (§7.4): taken off as they
     * were added (way -1), one for each part a cost took from (§7.9), or put
     * back as they're removed (way 1), each on the part its cost took it
     * from, as the cost's own entries say. What a cost from before 7f took
     * named no part: it goes back on the running balance, where it came
     * from. One put back is put back whether or not the company still uses
     * cash advances: the money is the person's again.
     */
    static async spent(
        tx: Prisma.TransactionClient,
        companyId: string,
        taskId: string,
        costs: readonly { id: string; authorId: string | null; part: number; parts?: readonly SpentPart[] }[],
        way: -1 | 1,
        by: Mover,
    ) {
        let paid = costs.filter((c): c is { id: string; authorId: string; part: number; parts?: readonly SpentPart[] } => !!c.authorId && c.part > 0)
        if (!paid.length) return
        let gone: string[] = []
        let taken = new Map<string, SpentPart[]>(paid.map(c => [c.id, [...(c.parts ?? [{ taskId: null, clientId: null, amount: c.part }])]]))
        if (way === 1) {
            // What each took from, held first (holdParts); then each person's
            // advance, in one order, so two removals don't wait on each other.
            await holdParts(tx, [...(await takenBy(tx, paid)).values()].flat())
            const authors = [...new Set(paid.map(c => c.authorId))].sort()
            for (const authorId of authors) await CashAdvanceService.lockPerson(tx, authorId)
            // Someone deleted for good since has no advance to put it back on:
            // theirs went with them, held at nothing (UserService.delete).
            const here = await tx.user.findMany({ where: { id: { in: authors } }, select: { id: true, status: true } })
            paid = paid.filter(c => here.some(u => u.id === c.authorId))
            if (!paid.length) return
            gone = here.filter(u => u.status === GONE).map(u => u.id)
            taken = await takenBy(tx, paid)
        }
        const date = new Date(`${await todayIn(companyId, tx)}T00:00:00Z`)
        await tx.cashAdvanceEntry.createMany({
            data: paid.flatMap(c => (taken.get(c.id) ?? []).map(p => ({
                companyId, userId: c.authorId, kind: "SPENT" as const, amount: cents(way * p.amount), date,
                costId: c.id, taskId, forTaskId: p.taskId, forClientId: p.clientId, recordedById: by.id, recordedByName: by.name ?? null,
            }))),
        })
        // Put back on a client since archived, it joins the running balance
        // as the rest of that client's money did (§7.9): nothing could spend
        // it there. A task's own money comes back only to a task in progress.
        if (way === 1) {
            const clients = [...new Set(paid.flatMap(c => (taken.get(c.id) ?? []).flatMap(p => p.clientId ? [p.clientId] : [])))]
            const archived = clients.length ? await tx.client.findMany({ where: { id: { in: clients }, archivedAt: { not: null } }, select: { id: true } }) : []
            for (const c of paid) {
                for (const p of taken.get(c.id) ?? []) {
                    if (p.clientId && archived.some(a => a.id === p.clientId)) await movedToRunning(tx, companyId, c.authorId, { taskId: null, clientId: p.clientId }, "CLIENT_ARCHIVED", by)
                }
            }
        }
        // Someone whose contract has ended holds nothing: what's put back on
        // theirs becomes a debt at once, as at their leaving (§7.3), where the
        // package has Payroll (toDebt).
        for (const userId of gone) await CashAdvanceService.toDebt(tx, companyId, userId, null, { dueDate: new Date(), by })
    }

    /**
     * Leaving the company (§7.3): what they still hold becomes a debt,
     * recovered as other debts are. An entry of its own takes the balance to
     * nothing, and the debt names it as its source. Under the hold on their
     * advance each entry is recorded under; `counted` is what the settlement
     * counted, and anything else since is refused, as the statement would no
     * longer add up. Null counts whatever they hold, as an ending dated ahead
     * takes effect. Null when nothing is held.
     *
     * Debts are payroll's, recovered through payroll or the final settlement,
     * so whatever they hold becomes one only where the company's package
     * includes Payroll. Without it, nothing could recover the debt and no
     * screen there shows one: the balance stays theirs, on the Cash advances
     * tab, until its return is recorded, and this is null. What a settlement
     * counted is a debt all the same: a settlement is only worked out where
     * there's Payroll (SettlementService.preview).
     */
    static async toDebt(
        tx: Prisma.TransactionClient,
        companyId: string,
        userId: string,
        counted: number | null,
        debt: { dueDate: Date; by: { id: string; name?: string | null } },
    ) {
        if (counted === null && !(await companyHasModule(companyId, "PAYROLL", tx))) return null
        // What they hold for tasks and clients, moved below, held first (holdParts).
        await holdParts(tx, (await heldFor(tx, companyId, userId)).map(h => h.key))
        await CashAdvanceService.lockPerson(tx, userId)
        const held = await balanceOf(tx, companyId, userId)
        if (counted !== null && held !== cents(counted)) throw new Error("CASH_ADVANCE_CHANGED")
        if (held <= 0) return null
        // What's for a task or a client is moved to the running balance first
        // (§7.9), so each part comes to nothing with the whole.
        await CashAdvanceService.moveToRunning(tx, companyId, userId, debt.by)
        const entry = await tx.cashAdvanceEntry.create({
            data: {
                companyId, userId, kind: "DEBT", amount: -held, date: new Date(`${await todayIn(companyId, tx)}T00:00:00Z`),
                recordedById: debt.by.id, recordedByName: debt.by.name ?? null,
            },
            select: { id: true },
        })
        return tx.debt.create({
            data: { userId, companyId, amount: held, source: CASH_ADVANCE_DEBT, sourceId: entry.id, dueDate: debt.dueDate },
        })
    }

    /**
     * What an advance for this person can be for (§7.9): the open tasks
     * they're on, and the company's clients not archived, by name, of those
     * whoever gives it sees. For whoever may give them an advance.
     */
    static async purposes(user: Actor & { id: string }, userId: string) {
        const person = userId ? await prisma.user.findUnique({ where: { id: userId }, select: PERSON }) : null
        if (!person?.companyId || person.role === "SUPER_ADMIN") throw new Error("CASH_ADVANCE_NOT_FOUND")
        const companyId = person.companyId
        if (!can(user, "cash_advances.give", { companyId, userId: person.id, teamLeaderId: person.teamLeaderId })) throw new Error("CASH_ADVANCE_NOT_FOUND")
        await inUse(companyId)
        // Custody for a task or a client, while the company has it on (§7.42).
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: { cashAdvancesForPurposes: true } })
        const on = !!company?.cashAdvancesForPurposes
        const [tasks, clients, accounts, personal, holds] = await Promise.all([
            prisma.task.findMany({
                where: { companyId, status: { notIn: [...DECIDED] }, assignees: { some: { id: person.id } } },
                select: { id: true, title: true },
                orderBy: [{ deadline: "asc" }, { title: "asc" }, { id: "asc" }],
            }),
            prisma.client.findMany({ where: { AND: [{ companyId, archivedAt: null }, seenClients(user)] }, select: { id: true, name: true, nameAr: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
            CashAccountService.sources(user, companyId),
            canGiveOwn(prisma, user, companyId),
            canHold(prisma, person.id, companyId),
        ])
        // Only someone whose role has Hold custody can be given it, or give
        // from their own (LATER_CHANGES_PLAN.md §7.51).
        return on
            ? { on: true, tasks, clients, holds, funding: { accounts, personal } }
            : { on: false, tasks: [], clients: [], holds, funding: { accounts, personal } }
    }

    static async reverseAccountFunding(session: Session, companyId: string, accountId: string, movementId: string, title: string) {
        const user = session.user
        if (!can(user, "cash_accounts.manage", { companyId })) throw new Error("CASH_ACCOUNT_NOT_FOUND")
        await assertStepUp(session, "cash_accounts.manage")
        return prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
            await inUse(companyId, tx)
            const initial = await tx.cashAccountMovement.findFirst({ where: { id: movementId, accountId, kind: "CUSTODY", account: { companyId } } })
            const credit = initial?.custodyEntryId ? await tx.cashAdvanceEntry.findFirst({
                where: { id: initial.custodyEntryId, companyId, kind: "GIVEN" },
            }) : null
            if (!initial || !credit) throw new Error("CASH_ACCOUNT_TRANSFER_MISSING")
            const part = { taskId: credit.forTaskId, clientId: credit.forClientId }
            await holdParts(tx, [part])
            const account = await lockCashAccount(tx, companyId, accountId)
            await CashAdvanceService.lockPerson(tx, credit.userId)
            if (await tx.cashAccountMovement.findUnique({ where: { reversesId: initial.id }, select: { id: true } })) {
                throw new Error("CASH_ACCOUNT_ALREADY_REVERSED")
            }
            const previous = await tx.cashAdvanceEntry.findUnique({ where: { id: credit.id },
                select: { forTaskId: true, forClientId: true, user: { select: { companyId: true, status: true } } } })
            if (!previous || previous.user.companyId !== companyId || previous.forTaskId !== part.taskId || previous.forClientId !== part.clientId) {
                throw new Error("CASH_ACCOUNT_TRANSFER_MISSING")
            }
            const amount = -Number(initial.amount)
            const date = new Date(`${await todayIn(companyId, tx)}T00:00:00Z`)
            const correction = { companyId, userId: credit.userId, kind: "CORRECTION" as const, date, note: title,
                recordedById: user.id, recordedByName: user.name, fundingSource: account.name, transferTitle: title }
            // Given as running custody, what the company owed them then comes back (§7.51): not once they've
            // left, when their final settlement has paid it.
            const owed = part.taskId || part.clientId || leftCompany(previous.user, companyId) ? 0 : await owedBefore(tx, credit)
            if (!await takeBack(tx, correction, part, amount, owed)) throw new Error("CASH_ACCOUNT_REVERSAL_SPENT")
            await tx.cashAdvanceEntry.update({ where: { id: credit.id }, data: { fundingReversedAt: new Date() } })
            const changed = await postCashMovement(tx, account, user, { kind: "REVERSAL", title, amount, reversesId: initial.id,
                recipientId: initial.recipientId, recipientName: initial.recipientName })
            await AuditLogService.log("REVERSE_CASH_ACCOUNT_TRANSFER", "CASH_ACCOUNT", account.id, {
                tx, companyId, ...(user.role === "SUPER_ADMIN" ? { superAdminId: user.id } : { userId: user.id }),
                ...changesOf({ balance: account.balance.toFixed(2) }, { balance: changed.balance.toFixed(2) }),
                details: { name: account.name, title, amount: amount.toFixed(2), forUserId: credit.userId },
                // The transfer it reverses, and what that gave them.
                links: [{ type: "CASH_ACCOUNT_MOVEMENT", id: initial.id }, { type: "CASH_ADVANCE_ENTRY", id: credit.id }],
            })
            return changed
        })
    }

    /**
     * Whether an entry may be on this part of a person's advance (§7.9). An
     * advance for a task: one of the company's, the person on it, not yet
     * decided. For a client: one of the company's that whoever gives it sees
     * (client-visibility.ts), not archived. A return or
     * a correction: a part they hold money in, or have.
     */
    static async assertFor(tx: Prisma.TransactionClient, giver: Actor, kind: RecordedKind, companyId: string, userId: string, part: AdvanceFor) {
        if (!part.taskId && !part.clientId) return
        if (kind !== "GIVEN") {
            const has = await tx.cashAdvanceEntry.count({ where: { companyId, userId, forTaskId: part.taskId, forClientId: part.clientId } })
            if (!has) throw new Error("CASH_ADVANCE_FOR_INVALID")
            return
        }
        // Given for a task or a client only while the company has it on
        // (LATER_CHANGES_PLAN.md §7.42). Read once the company is held
        // (record), so it can't go off meanwhile.
        const company = await tx.company.findUnique({ where: { id: companyId }, select: { cashAdvancesForPurposes: true } })
        if (!company?.cashAdvancesForPurposes) throw new Error("CASH_ADVANCE_FOR_OFF")
        if (part.taskId) {
            const task = await tx.task.findFirst({ where: { id: part.taskId, companyId }, select: { status: true, assignees: { where: { id: userId }, select: { id: true } } } })
            if (!task) throw new Error("CASH_ADVANCE_FOR_INVALID")
            if ((DECIDED as readonly string[]).includes(task.status)) throw new Error("CASH_ADVANCE_TASK_DONE")
            if (!task.assignees.length) throw new Error("CASH_ADVANCE_NOT_ON_TASK")
        } else {
            const client = await tx.client.findFirst({ where: { id: part.clientId!, companyId }, select: { archivedAt: true } })
            if (!client || !await seesClient(giver, { clientId: part.clientId!, companyId }, tx)) throw new Error("CASH_ADVANCE_FOR_INVALID")
            if (client.archivedAt) throw new Error("CASH_ADVANCE_CLIENT_ARCHIVED")
        }
    }

    /**
     * Moves what a person holds for each task and client to their running
     * balance (§7.9): a pair of Moved entries for each, taken from the one
     * and added to the other. Under the hold on their advance.
     */
    static async moveToRunning(tx: Prisma.TransactionClient, companyId: string, userId: string, by: { id: string; name?: string | null }) {
        const held = await heldFor(tx, companyId, userId)
        if (!held.length) return
        const date = new Date(`${await todayIn(companyId, tx)}T00:00:00Z`)
        const entry = { companyId, userId, kind: "MOVED" as const, date, recordedById: by.id, recordedByName: by.name ?? null }
        await tx.cashAdvanceEntry.createMany({
            data: held.flatMap(h => [
                { ...entry, amount: -h.amount, forTaskId: h.key.taskId, forClientId: h.key.clientId },
                { ...entry, amount: h.amount },
            ]),
        })
    }

    /**
     * Before a task is deleted (§7.4, §7.9): what its costs took from and the
     * task itself are held (holdParts), then everyone whose advance its
     * deletion changes, its costs' authors and whoever holds money for it,
     * all in one order, before anything is put back or moved. Held in two
     * steps, two deletions could each hold one and wait for the other.
     */
    static async holdForTaskDelete(tx: Prisma.TransactionClient, companyId: string, taskId: string, costs: readonly { id: string; authorId: string | null; part: number }[]) {
        const paid = costs.filter((c): c is { id: string; authorId: string; part: number } => !!c.authorId && c.part > 0)
        const taken = paid.length ? await takenBy(tx, paid) : new Map<string, SpentPart[]>()
        await holdParts(tx, [{ taskId, clientId: null }, ...[...taken.values()].flat()])
        const holders = await tx.cashAdvanceEntry.findMany({ where: { companyId, forTaskId: taskId, forClientId: null }, distinct: ["userId"], select: { userId: true } })
        for (const userId of [...new Set([...paid.map(c => c.authorId), ...holders.map(h => h.userId)])].sort()) await CashAdvanceService.lockPerson(tx, userId)
    }

    /**
     * What's held for a task as it's transferred in place (§7.9, 7h; task
     * transfer in place), as transferPlan says: whoever stays on it keeps
     * theirs, untouched; whoever's taken off passes theirs to the receiver,
     * for the same task, who confirms receiving it, with two-factor sign-in
     * (assertCode, asked once, and only if anything passes), or it joins
     * their own running balance.
     *
     * Under the hold on the task, which the transfer has updated, and on
     * each person's advance, taken here in the order of their ids. Each is a
     * pair of entries and a line in the audit log.
     */
    static async followTransfer(tx: Prisma.TransactionClient, move: {
        companyId: string
        taskId: string
        /** Who's on the task, and who the transfer leaves on it. */
        current: readonly string[]
        next: readonly string[]
        /** Who takes what those taken off hold, as picked: one of `next`, or null. */
        picked: string | null
        /** Whether whoever transfers it may give and settle this person's advance. */
        mayPass: (person: { id: string; teamLeaderId: string | null }) => boolean
        assertCode: () => Promise<void>
        by: Mover
    }) {
        const { companyId, taskId, by } = move
        const from = { taskId, clientId: null }
        const people = [...new Set([...move.current, ...move.next])].sort()
        for (const id of people) await CashAdvanceService.lockPerson(tx, id)
        // The task's company's people only, read under their holds: money passes
        // only to someone of it, at work (Codex on PR 241).
        const found = new Map((await tx.user.findMany({ where: { id: { in: people }, companyId }, select: { id: true, firstName: true, lastName: true, teamLeaderId: true, status: true } })).map(u => [u.id, u]))
        const nameOfId = (id: string) => { const u = found.get(id); return u ? nameOf(u) : null }
        const held = await Promise.all(move.current.map(async userId => ({ userId, amount: await partOf(tx, companyId, userId, from) })))
        const plan = transferPlan({
            current: move.current, next: move.next, held, picked: move.picked,
            mayPass: id => { const u = found.get(id); return !!u && move.mayPass({ id, teamLeaderId: u.teamLeaderId }) },
            mayReceive: id => atWork(found.get(id)),
        })
        // Theirs to pass on, but to whom: the transfer has to say.
        if (plan.needsReceiver) throw new Error("TRANSFER_HELD_RECEIVER_REQUIRED")
        if (plan.moves.some(m => m.what === "PASSED")) await move.assertCode()

        const date = new Date(`${await todayIn(companyId, tx)}T00:00:00Z`)
        const superAdmin = by.role === "SUPER_ADMIN"
        const entry = { companyId, kind: "TRANSFERRED" as const, date, recordedById: by.id, recordedByName: by.name ?? null }
        const log = (fromUserId: string, toUserId: string, amount: number) => tx.auditLog.create({
            data: {
                action: "TRANSFER_CASH_ADVANCE", entityType: "USER", entityId: toUserId, companyId,
                userId: superAdmin ? null : by.id, superAdminId: superAdmin ? by.id : null,
                details: { amount, taskId, fromUserId, toUserId },
            },
        })
        for (const m of plan.moves) {
            if (m.what === "RUNNING") {
                await movedToRunning(tx, companyId, m.userId, from, "TAKEN_OFF", by)
            } else {
                const to = m.to!
                await tx.cashAdvanceEntry.createMany({
                    data: [
                        { ...entry, userId: m.userId, amount: -m.amount, forTaskId: taskId, counterpartName: nameOfId(to) },
                        // Theirs to spend now, for the same task, and to confirm receiving, as an advance given.
                        { ...entry, userId: to, amount: m.amount, forTaskId: taskId, counterpartName: nameOfId(m.userId) },
                    ],
                })
                await log(m.userId, to, m.amount)
            }
        }
    }

    /**
     * What Transfer task's dialog says will happen to what's held for the
     * task (§7.9, 7h), before it's sent: the same plan the transfer follows,
     * with each person's name, and the amount only where whoever transfers
     * it may see that person's cash advance, or it's their own. Whether a
     * receiver is to be picked: where it's left with more than one person and
     * someone taken off would pass theirs on.
     */
    static async transferPreview(user: Actor & { id: string }, task: { companyId: string; taskId: string; current: readonly string[]; next: readonly string[]; picked: string | null }) {
        const { companyId, current, next } = task
        const sums = await prisma.cashAdvanceEntry.groupBy({
            by: ["userId"], where: { companyId, forTaskId: task.taskId, forClientId: null, userId: { in: [...current] } }, _sum: { amount: true },
        })
        const held = sums.map(s => ({ userId: s.userId, amount: cents(Number(s._sum.amount ?? 0)) })).filter(h => h.amount > 0)
        if (!held.length) return { moves: [], pickReceiver: false }
        const people = new Map((await prisma.user.findMany({
            // The task's company's only: anyone else named in the query is no one here.
            where: { id: { in: [...new Set([...held.map(h => h.userId), ...next])] }, companyId }, select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, teamLeaderId: true, status: true },
        })).map(u => [u.id, u]))
        const target = (id: string) => ({ companyId, userId: id, teamLeaderId: people.get(id)?.teamLeaderId ?? null })
        const mayPass = (id: string) => people.has(id) && can(user, "cash_advances.give", target(id))
        const picked = task.picked && next.includes(task.picked) ? task.picked : null
        const mayReceive = (id: string) => atWork(people.get(id))
        const plan = transferPlan({ current, next, held, picked, mayPass, mayReceive })
        // Each name in both languages, for the dialog to say in the page's (PR 413).
        const named = (id: string) => ({ id, ...namesOf(people.get(id)) })
        const seen = (id: string) => id === user.id || can(user, "cash_advances.view", target(id))
        return {
            moves: plan.moves.map(m => ({
                person: named(m.userId), what: m.what,
                to: m.what === "PASSED" && m.to ? named(m.to) : null,
                amount: seen(m.userId) ? m.amount : null,
            })),
            pickReceiver: transferPlan({ current, next, held, picked: null, mayPass, mayReceive }).needsReceiver,
        }
    }

    /**
     * Moves what everyone holds for one task or one client to their running
     * balance (§7.9, 7g): as the task is approved or deleted, or the client
     * archived or deleted. Each person's advance is held in the order of
     * their ids, so no cost spends it meanwhile and two moves can't wait on
     * each other, and what they hold is read again under it.
     */
    static async movePart(tx: Prisma.TransactionClient, companyId: string, part: AdvanceFor, because: MovedBecause, by: Mover) {
        await CashAdvanceService.moveParts(tx, [{ companyId, part }], because, by)
    }

    /**
     * The same for several tasks or clients at once, as Mark all as paid
     * completes them: everyone holding for any of them is held first, in the
     * order of their ids, then each part moves. Their rows are the caller's
     * to hold, before this.
     */
    static async moveParts(tx: Prisma.TransactionClient, items: readonly { companyId: string; part: AdvanceFor }[], because: MovedBecause, by: Mover) {
        const wanted = items.filter(i => i.part.taskId || i.part.clientId)
        if (!wanted.length) return
        const holders = await tx.cashAdvanceEntry.findMany({
            where: { OR: wanted.map(i => ({ companyId: i.companyId, forTaskId: i.part.taskId, forClientId: i.part.clientId })) },
            distinct: ["companyId", "userId", "forTaskId", "forClientId"],
            select: { companyId: true, userId: true, forTaskId: true, forClientId: true },
        })
        for (const userId of [...new Set(holders.map(h => h.userId))].sort()) await CashAdvanceService.lockPerson(tx, userId)
        const order = [...holders].sort((a, b) => a.userId.localeCompare(b.userId) || (a.forTaskId ?? "").localeCompare(b.forTaskId ?? "") || (a.forClientId ?? "").localeCompare(b.forClientId ?? ""))
        for (const h of order) await movedToRunning(tx, h.companyId, h.userId, { taskId: h.forTaskId, clientId: h.forClientId }, because, by)
    }

    /**
     * Move to running balance, by hand (§7.9, 7g): all a person holds for one
     * task or one client, for a task that's stuck or won't be finished, as
     * for a client. For whoever may give and settle their advances, with
     * two-factor sign-in, as any entry that moves money.
     */
    static async move(session: Session, userId: string, input: { forTaskId?: unknown; forClientId?: unknown }) {
        await assertStepUp(session, "cash_advances.give")
        const part = forOf(input)
        if (!part || (!part.taskId && !part.clientId)) throw new Error("CASH_ADVANCE_FOR_INVALID")
        const person = userId ? await prisma.user.findUnique({ where: { id: userId }, select: PERSON }) : null
        if (!person?.companyId || person.role === "SUPER_ADMIN") throw new Error("CASH_ADVANCE_NOT_FOUND")
        const companyId = person.companyId
        // Another company's, and one's own, are none of theirs (§7.8).
        if (!can(session.user as Actor, "cash_advances.give", { companyId, userId: person.id, teamLeaderId: person.teamLeaderId })) throw new Error("CASH_ADVANCE_NOT_FOUND")
        return prisma.$transaction(async tx => {
            // As an entry recorded: the company's switch can't go off meanwhile.
            await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR KEY SHARE`
            await inUse(companyId, tx)
            await holdParts(tx, [part])
            await CashAdvanceService.lockPerson(tx, person.id)
            const moved = await movedToRunning(tx, companyId, person.id, part, "BY_HAND", { id: session.user.id, name: session.user.name, role: session.user.role })
            if (!moved) throw new Error("CASH_ADVANCE_NOTHING_HELD")
            return { moved, balance: await balanceOf(tx, companyId, person.id) }
        })
    }

    /** What one person holds, which keeps them from being deleted for good (§7.4). */
    static async heldBy(companyId: string, userId: string, db: Db = prisma): Promise<number> {
        return balanceOf(db, companyId, userId)
    }

    /**
     * Holds one person's advance until the transaction ends: each entry is
     * recorded under it, and deleting the person for good takes it too, so
     * what they hold is what's seen.
     */
    static async lockPerson(tx: Prisma.TransactionClient, userId: string) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cash-advance:${userId}`}, 0))::text`
    }

    /** What a company's people hold between them: what the switches' card shows (§7.6). */
    static async heldIn(companyId: string, db: Db = prisma): Promise<number> {
        const parts = await db.cashAdvanceEntry.groupBy({
            by: ["userId", "forTaskId", "forClientId"], where: { companyId }, _sum: { amount: true },
        })
        return cents(parts.reduce((sum, part) => sum + Math.max(0, Number(part._sum.amount ?? 0)), 0))
    }

    /**
     * What the company owes them in custody as their contract ends
     * (LATER_CHANGES_PLAN.md §7.42): their whole balance below zero, what
     * they hold for tasks and clients counted against it. Nothing at or above.
     */
    static async owedAtEnd(companyId: string, userId: string, db: Db = prisma): Promise<number> {
        return Math.max(0, -(await balanceOf(db, companyId, userId)))
    }

    /**
     * Pays what the company owes them in custody with their final settlement
     * (§7.42), in its transaction: holds their advance as a debt from it would,
     * refuses it as changed unless it's what the settlement counted, moves
     * what's for a task or a client to the running balance, and records a
     * settlement entry bringing the whole to nothing.
     */
    static async settleAtEnd(
        tx: Prisma.TransactionClient,
        companyId: string,
        userId: string,
        counted: number,
        settlementId: string,
        by: { id: string; name?: string | null; superAdmin: boolean },
    ) {
        await holdParts(tx, (await heldFor(tx, companyId, userId)).map(h => h.key))
        await CashAdvanceService.lockPerson(tx, userId)
        const owed = await CashAdvanceService.owedAtEnd(companyId, userId, tx)
        if (cents(owed) !== cents(counted)) throw new Error("CASH_ADVANCE_CHANGED")
        // Above zero, the debt made of it moves what's held for tasks and clients. At or below, it's moved
        // here, so parts that cancel out are closed too and nothing stays on their custody (Codex review on
        // PR 522).
        if (await balanceOf(tx, companyId, userId) > 0) return null
        await CashAdvanceService.moveToRunning(tx, companyId, userId, by)
        if (owed <= 0) return null
        const date = await todayIn(companyId, tx)
        const entry = await tx.cashAdvanceEntry.create({
            data: {
                companyId, userId, kind: "SETTLED", amount: cents(owed), date: new Date(`${date}T00:00:00Z`),
                recordedById: by.id, recordedByName: by.name ?? null,
            },
            select: { id: true },
        })
        await tx.auditLog.create({
            data: {
                action: "SETTLE_CASH_ADVANCE", entityType: "USER", entityId: userId, companyId,
                userId: by.superAdmin ? null : by.id, superAdminId: by.superAdmin ? by.id : null,
                details: { entryId: entry.id, amount: cents(owed), date, balance: 0, runningBefore: -cents(owed), runningAfter: 0, settlementId },
            },
        })
        return entry
    }

    static async hasOutstanding(companyId: string, userId: string | undefined, db: Db = prisma): Promise<boolean> {
        const outstanding = await db.cashAdvanceEntry.groupBy({
            by: ["userId", "forTaskId", "forClientId"], where: { companyId, ...(userId && { userId }) },
            having: { amount: { _sum: { not: 0 } } },
        })
        return outstanding.length > 0
    }

    /**
     * Refuses to switch cash advances off while anyone holds advance money
     * (§7.6). Holds the company, so no advance is recorded meanwhile: each
     * holds it too, first (record).
     */
    static async assertNoneHeld(tx: Prisma.TransactionClient, companyId: string) {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`
        if (await CashAdvanceService.hasOutstanding(companyId, undefined, tx)) throw new Error("CASH_ADVANCES_HELD")
    }

    /** What a company's people hold for tasks and clients between them (§7.42). */
    static async heldForPurposesIn(companyId: string, db: Db = prisma): Promise<number> {
        const parts = await db.cashAdvanceEntry.groupBy({
            by: ["userId", "forTaskId", "forClientId"],
            where: { companyId, OR: [{ forTaskId: { not: null } }, { forClientId: { not: null } }] },
            _sum: { amount: true },
        })
        return cents(parts.reduce((sum, part) => sum + Math.abs(Number(part._sum.amount ?? 0)), 0))
    }

    /**
     * Refuses to switch custody for a task or a client off while anyone has
     * a balance on one (LATER_CHANGES_PLAN.md §7.42). Holds the company, as
     * assertNoneHeld does, so none is given meanwhile.
     */
    static async assertNoneHeldForPurposes(tx: Prisma.TransactionClient, companyId: string) {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`
        if (await CashAdvanceService.heldForPurposesIn(companyId, tx) > 0) throw new Error("CASH_ADVANCES_PURPOSE_HELD")
    }
}
