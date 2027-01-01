import { prisma } from "@/lib/prisma"
import { isRollbackAction, rollbackReasonOf, type RollbackItem, type RollbackState } from "@/lib/rollback"
import { assertFreshCode, type CodeAsker } from "@/lib/fresh-code"
import { IMPORTS, PUNCHES } from "./rollback-attendance"
import { ACCOUNTS, CUSTODY, MOVED } from "./rollback-custody"
import { CLIENT_EXPENSES, EXPENSES } from "./rollback-expenses"
import type { AnyKind, Db, Entry } from "./rollback-kind"
import { ADJUSTMENTS, CHARGES, STATEMENTS } from "./rollback-money"
import { PAYMENTS } from "./rollback-payments"
import { PAYROLLS } from "./rollback-payroll"
import { DEBTS, LEAVES, SALARY_ADVANCES } from "./rollback-requests"
import { COMPANIES, SALARIES } from "./rollback-settings"
import { TRANSFERS } from "./rollback-transfer"
import { OBLIGATIONS, TASKS } from "./rollback-work"

/**
 * Rolling back an act from its own entry in the audit log
 * (LATER_CHANGES_PLAN.md §7.66): the Super Admin's alone, with a written
 * reason and a code entered for it. The item is read again under its locks,
 * and put back whole or not at all: refused where it isn't as the act left
 * it, or isn't as the dialog showed it. The rollback has an entry of its own,
 * linked to the one it undid, so none is undone twice. How each kind of act
 * is undone is its own file's (rollback-kind.ts).
 */

type Session = { user: CodeAsker & { role?: string | null; name?: string | null } }

export const ROLLBACK_KINDS: readonly AnyKind[] = [
    EXPENSES, CLIENT_EXPENSES, CHARGES, STATEMENTS, TASKS, OBLIGATIONS, ADJUSTMENTS, PUNCHES, IMPORTS, PAYMENTS, CUSTODY, MOVED, ACCOUNTS,
    LEAVES, SALARY_ADVANCES, DEBTS, TRANSFERS, SALARIES, COMPANIES, PAYROLLS,
]

/** How an entry is rolled back, or null for one that isn't. */
const kindOf = (entry: Entry): AnyKind | null =>
    ROLLBACK_KINDS.find(k => isRollbackAction(entry.action) && k.actions.includes(entry.action) && (k.offered?.(entry) ?? true)) ?? null

function assertSuperAdmin(session: Session) {
    if (session.user.role !== "SUPER_ADMIN") throw new Error("FORBIDDEN")
}

export class RollbackService {
    /** Each of these entries' rollback, for the list: none for an act that has none. */
    static async statesOf(entries: Entry[]): Promise<Map<string, RollbackState>> {
        const byKind = ROLLBACK_KINDS.map(kind => ({ kind, those: entries.filter(e => kindOf(e) === kind) })).filter(k => k.those.length > 0)
        if (byKind.length === 0) return new Map()
        const [standings, undone] = await Promise.all([
            Promise.all(byKind.map(async ({ kind, those }) => {
                const standing = await kind.read(prisma, those, false)
                return those.map(entry => [entry.id, standing(entry).why] as const)
            })),
            prisma.auditLog.findMany({
                where: { rollbackOfId: { in: byKind.flatMap(k => k.those.map(e => e.id)) } },
                select: { rollbackOfId: true, createdAt: true, superAdmin: { select: { firstName: true, lastName: true } } },
            }),
        ])
        const done = new Map(undone.map(e => [e.rollbackOfId, e]))
        return new Map(standings.flat().map(([id, why]): [string, RollbackState] => {
            const by = done.get(id)
            if (by) return [id, { state: "done", at: by.createdAt.toISOString(), by: by.superAdmin ? `${by.superAdmin.firstName} ${by.superAdmin.lastName}`.trim() : null }]
            return [id, why ? { state: "closed", why } : { state: "open" }]
        }))
    }

    /** What rolling this entry back is about, as the dialog opens. Refused as the rollback itself would be. */
    static async preview(session: Session, id: string): Promise<RollbackItem> {
        assertSuperAdmin(session)
        return (await this.open(prisma, id)).item
    }

    /** The entry and its item, where it can be rolled back; else refused with why. */
    private static async open(db: Db, id: string) {
        const entry = await db.auditLog.findUnique({ where: { id }, select: { id: true, action: true, entityId: true, details: true, links: true } })
        if (!entry) throw new Error("ROLLBACK_ENTRY_NOT_FOUND")
        const kind = kindOf(entry)
        if (!kind) throw new Error("ROLLBACK_NOT_OFFERED")
        if (await db.auditLog.findUnique({ where: { rollbackOfId: id }, select: { id: true } })) throw new Error("ROLLBACK_ALREADY")
        const { why, item, row } = (await kind.read(db, [entry], true))(entry)
        if (why) throw new Error(`ROLLBACK_${why}`)
        return { entry, kind, item: item!, row }
    }

    /** Rolls it back. The reason first, so a missing one doesn't use the code up. */
    static async rollBack(session: Session, id: string, input: { reason: unknown; code: unknown; seenAt: unknown }): Promise<void> {
        assertSuperAdmin(session)
        const reason = rollbackReasonOf(input.reason)
        if (!reason) throw new Error("ROLLBACK_REASON_NEEDED")
        const seen = await this.open(prisma, id)
        await assertFreshCode(session.user, input.code)

        const after = await prisma.$transaction(async tx => {
            await seen.kind.lock(tx, seen.entry, seen.row)
            const { entry, kind, item, row } = await this.open(tx, id)
            if (item.seenAt !== input.seenAt) throw new Error("ROLLBACK_CHANGED")
            return kind.undo(entry, row, { by: { tx, superAdminId: session.user.id, rollbackOfId: id }, reason, name: session.user.name ?? "" })
        }, { timeout: 120_000 }).catch((e: { code?: string }) => {
            // Two at once: the second's entry is refused (rollbackOfId is unique), and its change with it.
            throw e?.code === "P2002" ? new Error("ROLLBACK_ALREADY") : e
        })
        // What's worked out again from it, once it's saved: that never fails the rollback.
        await after?.()
    }
}
