import type { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"

type Db = Prisma.TransactionClient | typeof prisma
type Owned = { companyId: string | null } | null

/**
 * The company an audit entry is about, by what it's on
 * (LATER_CHANGES_PLAN.md §7.66), where the act's own writer doesn't name it
 * in its details. Every other kind of item either is always named there, or
 * is no company's, such as a package (lib/audit-company.test.ts holds the
 * list whole).
 */
export const COMPANY_OF: Record<string, (db: Db, id: string) => Promise<string | null>> = {
    // Its own, so a company deleted is still named on the entry that says so.
    COMPANY: async (_db, id) => id,
    USER: async (db, id) => own(await db.user.findUnique({ where: { id }, select: { companyId: true } })),
    // Written on the person whose salary it is.
    SALARY: async (db, id) => own(await db.user.findUnique({ where: { id }, select: { companyId: true } })),
    TASK: async (db, id) => own(await db.task.findUnique({ where: { id }, select: { companyId: true } })),
    OBLIGATION: async (db, id) => own(await db.obligation.findUnique({ where: { id }, select: { companyId: true } })),
    REQUEST: async (db, id) => own(await db.request.findUnique({ where: { id }, select: { companyId: true } })),
    DAY_OFF_REQUEST: async (db, id) => own((await db.dayOffRequest.findUnique({ where: { id }, select: { user: { select: { companyId: true } } } }))?.user ?? null),
    // A client: VENDOR is its first name, kept in the log.
    VENDOR: async (db, id) => own(await db.client.findUnique({ where: { id }, select: { companyId: true } })),
    CLIENT: async (db, id) => own(await db.client.findUnique({ where: { id }, select: { companyId: true } })),
    CLIENT_EXPENSE: async (db, id) => own(await db.clientExpense.findUnique({ where: { id }, select: { companyId: true } })),
    CLIENT_MESSAGE: async (db, id) => own(await db.clientMessageTemplate.findUnique({ where: { id }, select: { companyId: true } })),
    SECTION: async (db, id) => own((await db.recordSection.findUnique({ where: { id }, select: { client: { select: { companyId: true } } } }))?.client ?? null),
    NOTE: async (db, id) => own((await db.clientRecord.findUnique({ where: { id }, select: { section: { select: { client: { select: { companyId: true } } } } } }))?.section.client ?? null),
    ROLE: async (db, id) => own(await db.role.findUnique({ where: { id }, select: { companyId: true } })),
    DEBT: async (db, id) => own(await db.debt.findUnique({ where: { id }, select: { companyId: true } })),
}
const own = (row: Owned) => row?.companyId ?? null

/** The company of an act on several items at once: theirs where it's one, none where a Super Admin's covers more. */
export const onlyOne = (companyIds: (string | null)[]): string | null => new Set(companyIds).size === 1 ? companyIds[0] : null

/** The company its writer put in the details, as most do. */
const named = (details: unknown): string | null => {
    const companyId = details && typeof details === "object" ? (details as { companyId?: unknown }).companyId : null
    return typeof companyId === "string" && companyId ? companyId : null
}

/**
 * An entry's company: the one its details name, or the item's own, or that of
 * whoever did it. What it's about comes before who did it, so a Super Admin's
 * acts, and the system's, are found with the company they were on. Read on
 * the act's own connection, inside its transaction where it has one.
 */
export async function companyOfEntry(db: Db, entry: { entityType: string; entityId: string; userId?: string | null; details?: unknown }): Promise<string | null> {
    return named(entry.details)
        ?? (await COMPANY_OF[entry.entityType]?.(db, entry.entityId))
        ?? (entry.userId ? await COMPANY_OF.USER(db, entry.userId) : null)
}
