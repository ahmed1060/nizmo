import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import type { RollbackAction, RollbackClosed, RollbackItem } from "@/lib/rollback"

/**
 * What rolling back needs of each kind of act (LATER_CHANGES_PLAN.md §7.66):
 * how its item stands, what else writes it, and putting it back.
 * RollbackService does the rest, the same for all: who may, the reason, the
 * code, and reading it again under its locks.
 */

export type Db = Prisma.TransactionClient | typeof prisma
export type Entry = { id: string; action: string; entityId: string; details?: unknown; links?: unknown }

/** How an entry's item stands: why it can't be rolled back, or null; what the dialog says of it; and its row, null where it's gone. */
export type Standing<Row> = { why: RollbackClosed | null; item: RollbackItem | null; row: Row | null }

/** What its own entry says of a rollback: whose it is and the entry it undoes, and the reason; and their name, for a status that says who left it. */
export type RolledBackBy = { by: { tx: Prisma.TransactionClient; superAdminId: string; rollbackOfId: string }; reason: string; name: string }

export type RollbackKind<Row> = {
    actions: readonly RollbackAction[]
    /** Whether this entry is one of them: an action that covers other acts too has a button only on these. */
    offered?: (entry: Entry) => boolean
    /** The entries' items, together. `whole` where one is about to be rolled back: the list leaves out what costs too much to ask of each. */
    read: (db: Db, entries: Entry[], whole: boolean) => Promise<(entry: Entry) => Standing<Row>>
    /** Waits for what else writes the item, before it's read again. */
    lock: (tx: Prisma.TransactionClient, entry: Entry, row: Row) => Promise<void>
    /** Puts it back as it was before the act, with its own entry. What it returns runs once that's saved. */
    undo: (entry: Entry, row: Row, rolledBack: RolledBackBy) => Promise<void | (() => Promise<void>)>
}

/** A kind among the others, each with a row of its own. */
export type AnyKind = RollbackKind<any>

export const closed = (why: RollbackClosed): Standing<never> => ({ why, item: null, row: null })

/** An entry's details, as an object. */
export const detailsOf = (entry: Pick<Entry, "details">): Record<string, unknown> =>
    entry.details && typeof entry.details === "object" && !Array.isArray(entry.details) ? entry.details as Record<string, unknown> : {}

/** These entries' items, each once. */
export const itemsOf = (entries: Entry[], ...actions: RollbackAction[]) =>
    [...new Set(entries.filter(e => actions.length === 0 || (actions as string[]).includes(e.action)).map(e => e.entityId))]

/** The latest of these acts on each item, by its entry's id: only that one can be undone. `is` leaves out others under the same action. */
export async function latestOf(db: Db, entityIds: string[], actions: string[], is: (entry: Entry) => boolean = () => true): Promise<Map<string, string>> {
    if (entityIds.length === 0) return new Map()
    const all = await db.auditLog.findMany({
        where: { entityId: { in: entityIds }, action: { in: actions } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, entityId: true, details: true },
    })
    return new Map(all.filter(is).map(e => [e.entityId, e.id]))
}

/** The same, leaving out those rolled back since: the one before stands again. */
export async function standingLatest(db: Db, entityIds: string[], actions: RollbackAction[], is: (entry: Entry) => boolean = () => true): Promise<Map<string, string>> {
    if (entityIds.length === 0) return new Map()
    const all = await db.auditLog.findMany({
        where: { entityId: { in: entityIds }, action: { in: actions } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, entityId: true, details: true },
    })
    const undone = new Set((await db.auditLog.findMany({ where: { rollbackOfId: { in: all.map(e => e.id) } }, select: { rollbackOfId: true } })).map(e => e.rollbackOfId))
    return new Map(all.filter(e => !undone.has(e.id) && is(e)).map(e => [e.entityId, e.id]))
}

export const dayOf = (at: Date) => at.toISOString().slice(0, 10)
