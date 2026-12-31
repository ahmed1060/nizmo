import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { canCompanyWide, type Actor } from "@/lib/permissions/can"
import { holdersOf } from "@/lib/permissions/holders"
import { UNREVIEWED_STATUSES } from "@/lib/task-reviewed"

/**
 * Which clients someone sees (CLIENTS_PLAN.md §9.2): those they're on, as the
 * responsible accountant or one of the others who work on the client; those
 * they have an open task or obligation for, while it's open; every one of the company's for
 * whoever holds See all clients; every company's for a Super Admin.
 *
 * It narrows which clients, and gives nothing: each entrance asks its own
 * permission first (clients.view, records.view and the rest), then this. It
 * holds wherever a client, or what's its, shows or is changed: its page,
 * records, places, fees, expenses, statements, tax position and people, what
 * they're picked from, what's counted and what's downloaded. One who isn't on
 * a client is answered as if there were no such client, so a link to it
 * doesn't confirm it.
 *
 * An open task or obligation lets its people in as if they were on the client
 * (the owner, 31 December). Nothing is kept for it: it's read from the work
 * each time, so it ends as that's reviewed, or as they come off it. Someone a
 * transfer took off a task isn't one of its people. A repeating obligation's
 * every repeat is its own, with its own people: whoever had the last one and
 * hasn't this one sees the client only while that last one is open. It
 * doesn't name them on the client.
 *
 * What stays: a task or an obligation shows by its own rules, with its
 * client's name. One that's finished or someone else's opens nothing behind
 * that name.
 */

/** Every one of their company's clients, or every company's for a Super Admin. */
export const seesAllClients = (user: Actor) => user.role === "SUPER_ADMIN" || canCompanyWide(user, "clients.view_all")

/** No client: for one who can't be told apart, or has no company. */
const NONE: Prisma.ClientWhereInput = { id: { in: [] } }

/** An open task, or an open obligation, one of these people is on. */
const openWorkOf = (person: Prisma.UserWhereInput) => ({ status: { in: [...UNREVIEWED_STATUSES] }, assignees: { some: person } })

/**
 * The clients they're on: as the responsible accountant, as one of the others
 * who work on them, or by an open task or obligation for them.
 */
export const clientsOf = (userId: string) => ({
    OR: [
        { responsibleAccountantId: userId },
        { staff: { some: { userId } } },
        { tasks: { some: openWorkOf({ id: userId }) } },
        { obligations: { some: openWorkOf({ id: userId }) } },
    ],
}) satisfies Prisma.ClientWhereInput

/** The clients any of these people are on, in the same ways: a team's, say. */
export const clientsOfAny = (people: Prisma.UserWhereInput) => ({
    OR: [
        { responsibleAccountant: people },
        { staff: { some: { user: people } } },
        { tasks: { some: openWorkOf(people) } },
        { obligations: { some: openWorkOf(people) } },
    ],
}) satisfies Prisma.ClientWhereInput

/**
 * The clients they see, for a query of clients. Within their company unless
 * they're a Super Admin, whose company the caller picks.
 */
export function seenClients(user: Actor): Prisma.ClientWhereInput {
    if (user.role === "SUPER_ADMIN") return {}
    if (!user.companyId) return NONE
    if (seesAllClients(user)) return { companyId: user.companyId }
    if (!user.id) return NONE
    return { companyId: user.companyId, ...clientsOf(user.id) }
}

/** What's a client's, for a query of what has one: nothing to narrow for whoever sees them all. */
export function ofSeenClients(user: Actor): { client?: Prisma.ClientWhereInput } {
    return seesAllClients(user) ? {} : { client: seenClients(user) }
}

/** What's a seen client's, and what's no client's: the company's own places, say. */
export function ofSeenClientsOrNone(user: Actor): { OR?: [{ clientId: null }, { client: Prisma.ClientWhereInput }] } {
    return seesAllClients(user) ? {} : { OR: [{ clientId: null }, { client: seenClients(user) }] }
}

/**
 * Whether they see this one client, of this company. Who's on it is read again
 * at each call, so one they were taken off closes at once; whoever sees them
 * all needs nothing read.
 */
export async function seesClient(user: Actor, of: { clientId: string; companyId: string | null | undefined }, db: Prisma.TransactionClient = prisma): Promise<boolean> {
    if (user.role === "SUPER_ADMIN") return true
    if (!user.id || !user.companyId || of.companyId !== user.companyId) return false
    if (seesAllClients(user)) return true
    return !!(await db.client.findFirst({ where: { AND: [{ id: of.clientId }, seenClients(user)] }, select: { id: true } }))
}

/** The same rule in SQL, for a query of `"Client"` as `c`: `AND …`, or nothing for whoever sees them all. */
export function andSeenClient(user: Actor): Prisma.Sql {
    if (seesAllClients(user)) return Prisma.empty
    if (!user.id || !user.companyId) return Prisma.sql`AND FALSE`
    const open = Prisma.join([...UNREVIEWED_STATUSES])
    return Prisma.sql`AND c."companyId" = ${user.companyId} AND (c."responsibleAccountantId" = ${user.id}
        OR EXISTS (SELECT 1 FROM "ClientStaff" cs WHERE cs."clientId" = c.id AND cs."userId" = ${user.id})
        OR EXISTS (SELECT 1 FROM "Task" ct JOIN "_MultipleAssignees" ca ON ca."A" = ct.id
            WHERE ct."clientId" = c.id AND ca."B" = ${user.id} AND ct.status::text IN (${open}))
        OR EXISTS (SELECT 1 FROM "Obligation" co JOIN "_ObligationAssignees" cp ON cp."A" = co.id
            WHERE co."clientId" = c.id AND cp."B" = ${user.id} AND co.status IN (${open})))`
}

/** Who sees this client, for "who should be told" of it: a condition on a User row of its company's. */
export const seersOf = (clientId: string): Prisma.UserWhereInput => ({
    OR: [
        holdersOf("clients.view_all"),
        { accountantFor: { some: { id: clientId } } },
        { clientStaff: { some: { clientId } } },
        { tasks: { some: { clientId, status: { in: [...UNREVIEWED_STATUSES] } } } },
        { obligations: { some: { clientId, status: { in: [...UNREVIEWED_STATUSES] } } } },
    ],
})
