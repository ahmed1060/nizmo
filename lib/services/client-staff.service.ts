import { prisma } from "@/lib/prisma"
import { nameInArabic } from "@/lib/names"
import { can, type Actor } from "@/lib/permissions/can"
import { contractEnded, ENDED_STATUSES } from "@/lib/client-accountant"
import { STAFF_AT_ONCE, type ClientTeam } from "@/lib/client-team"
import { AuditLogService } from "./audit-log.service"
import { accountantOf } from "./client-accountant.service"
import { seesClient } from "./client-visibility"
import { companyHasModule } from "./company-package"

/**
 * Who works on a client beside its responsible accountant (CLIENTS_PLAN.md
 * §9.2): any number of its company's people, who see the client and what's
 * its as the accountant does (client-visibility.ts). Shown to whoever sees the
 * client; added and removed by whoever may pick its accountant.
 */

const NAMED = { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const nameOf = (person: { firstName: string; lastName: string }) => `${person.firstName} ${person.lastName}`.trim()

async function clientOf(user: Actor, clientId: unknown, permission: "clients.view" | "clients.pick_accountant") {
    if (!can(user, permission)) throw new Error("CLIENT_STAFF_FORBIDDEN")
    if (typeof clientId !== "string" || !clientId) throw new Error("CLIENT_NOT_FOUND")
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, companyId: true } })
    if (!client || (user.role !== "SUPER_ADMIN" && client.companyId !== user.companyId) || !await seesClient(user, { clientId: client.id, companyId: client.companyId })) throw new Error("CLIENT_NOT_FOUND")
    return client
}

/** Its accountant and the others, those whose contracts have ended left out of the others. */
export async function clientTeam(user: Actor, clientId: unknown): Promise<ClientTeam> {
    const client = await clientOf(user, clientId, "clients.view")
    const [accountant, staff, portal] = await Promise.all([
        accountantOf(client.id),
        prisma.clientStaff.findMany({
            where: { clientId: client.id, user: { status: { notIn: [...ENDED_STATUSES] } } },
            select: { user: { select: NAMED } }, orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
        }),
        companyHasModule(client.companyId, "TAX_POSITION"),
    ])
    return { accountant, staff: staff.map(({ user: person }) => ({ id: person.id, name: nameOf(person), nameAr: nameInArabic(person) })), portal }
}

const auditIds = (user: Actor) => user.role === "SUPER_ADMIN" ? { superAdminId: user.id ?? null } : { userId: user.id ?? null }

/**
 * Adds people to a client: its company's, whose contracts haven't ended. One
 * already on it, or its responsible accountant, stays as they are. The client
 * is held first, as picking its accountant and archiving it hold it.
 */
export async function addClientStaff(user: Actor, body: unknown): Promise<{ added: number }> {
    const { clientId, userIds } = (body && typeof body === "object" ? body : {}) as { clientId?: unknown; userIds?: unknown }
    const client = await clientOf(user, clientId, "clients.pick_accountant")
    if (!Array.isArray(userIds) || !userIds.length || userIds.length > STAFF_AT_ONCE || userIds.some(id => typeof id !== "string" || !id)) throw new Error("CLIENT_STAFF_PEOPLE_REQUIRED")
    const ids = [...new Set(userIds as string[])].sort()
    return prisma.$transaction(async tx => {
        const [held] = await tx.$queryRaw<{ name: string; archivedAt: Date | null; responsibleAccountantId: string | null }[]>`
            SELECT name, "archivedAt", "responsibleAccountantId" FROM "Client" WHERE id = ${client.id} FOR UPDATE`
        if (!held) throw new Error("CLIENT_NOT_FOUND")
        if (held.archivedAt) throw new Error("CLIENT_ARCHIVED")
        const people = await tx.$queryRaw<{ id: string; firstName: string; lastName: string; companyId: string | null; role: string; status: string }[]>`
            SELECT id, "firstName", "lastName", "companyId", role::text AS role, status::text AS status FROM "User" WHERE id = ANY(${ids}) ORDER BY id FOR SHARE`
        if (people.length !== ids.length || people.some(person => person.companyId !== client.companyId || person.role === "SUPER_ADMIN")) throw new Error("CLIENT_STAFF_NOT_IN_COMPANY")
        if (people.some(person => contractEnded(person.status))) throw new Error("CLIENT_STAFF_CONTRACT_ENDED")
        const on = new Set((await tx.clientStaff.findMany({ where: { clientId: client.id, userId: { in: ids } }, select: { userId: true } })).map(row => row.userId))
        const added = people.filter(person => person.id !== held.responsibleAccountantId && !on.has(person.id))
        if (!added.length) return { added: 0 }
        await tx.clientStaff.createMany({ data: added.map(person => ({ clientId: client.id, userId: person.id })) })
        await AuditLogService.log("ADD_CLIENT_STAFF", "VENDOR", client.id, {
            tx, companyId: client.companyId, ...auditIds(user), details: { name: held.name, people: added.map(nameOf) },
        })
        return { added: added.length }
    }, { maxWait: 10_000, timeout: 20_000 })
}

/** Takes one of them off it: they stop seeing it at once, unless they see every client. */
export async function removeClientStaff(user: Actor, clientId: unknown, userId: unknown): Promise<{ removed: boolean }> {
    const client = await clientOf(user, clientId, "clients.pick_accountant")
    if (typeof userId !== "string" || !userId) throw new Error("CLIENT_STAFF_PEOPLE_REQUIRED")
    return prisma.$transaction(async tx => {
        const [held] = await tx.$queryRaw<{ name: string; archivedAt: Date | null }[]>`SELECT name, "archivedAt" FROM "Client" WHERE id = ${client.id} FOR UPDATE`
        if (!held) throw new Error("CLIENT_NOT_FOUND")
        if (held.archivedAt) throw new Error("CLIENT_ARCHIVED")
        const person = await tx.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } })
        const { count } = await tx.clientStaff.deleteMany({ where: { clientId: client.id, userId } })
        // Taken off by somebody else a moment before: nothing to write down.
        if (!count) return { removed: false }
        await AuditLogService.log("REMOVE_CLIENT_STAFF", "VENDOR", client.id, {
            tx, companyId: client.companyId, ...auditIds(user), details: { name: held.name, people: person ? [nameOf(person)] : [] },
        })
        return { removed: true }
    }, { maxWait: 10_000, timeout: 20_000 })
}
