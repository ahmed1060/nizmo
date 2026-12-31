import { prisma } from "@/lib/prisma"
import type { Actor } from "@/lib/permissions/can"
import { seenClients } from "./client-visibility"
import { problemsOf, type RunState, type StrangerClient, type UnfinishedClient } from "@/lib/tax-server/received"

/**
 * How the last run stands now (TAX_SERVER_PLAN.md): its clients as they are
 * today, so one matched, archived or finished since is counted as it is.
 */

/** A number no client has is asked about for this long after it was last sent. */
export const NOT_MATCHED_DAYS = 30

async function clientsByNumber(companyId: string) {
    const clients = await prisma.client.findMany({
        where: { companyId, taxNumberKey: { not: null } },
        select: { id: true, name: true, nameAr: true, taxNumber: true, taxNumberKey: true, archivedAt: true, taxPosition: { select: { asOf: true } } },
    })
    return new Map(clients.map(client => [client.taxNumberKey!, client]))
}

/** Null before the server's first run ends. */
export async function runState(companyId: string): Promise<RunState | null> {
    const server = await prisma.taxServer.findFirst({ where: { companyId, revokedAt: null }, select: { lastRunId: true, lastRunAt: true } })
    if (!server?.lastRunId || !server.lastRunAt) return null
    const [byKey, rows] = await Promise.all([clientsByNumber(companyId), prisma.taxServerClient.findMany({ where: { companyId } })])
    let updated = 0
    const unfinished: UnfinishedClient[] = []
    for (const row of rows) {
        const client = byKey.get(row.taxNumberKey)
        if (!client || client.archivedAt) continue
        const problems = problemsOf(row.problems)
        if (problems.length) unfinished.push({ id: client.id, name: client.name, nameAr: client.nameAr, taxNumber: client.taxNumber ?? row.taxNumber, problems, asOf: client.taxPosition?.asOf.toISOString().slice(0, 10) ?? null })
        // The last run's, or one's under way.
        else if (row.lastRunId === server.lastRunId || row.lastSentAt > server.lastRunAt) updated += 1
    }
    return { lastRunAt: server.lastRunAt.toISOString(), updated, unfinished: unfinished.sort((a, b) => a.name.localeCompare(b.name)) }
}

/** The numbers sent that no client here has. */
export async function notMatched(companyId: string, now = new Date()): Promise<StrangerClient[]> {
    const since = new Date(now.getTime() - NOT_MATCHED_DAYS * 86_400_000)
    const [byKey, rows] = await Promise.all([clientsByNumber(companyId), prisma.taxServerClient.findMany({ where: { companyId, lastSentAt: { gte: since } }, orderBy: [{ name: "asc" }, { taxNumberKey: "asc" }] })])
    return rows.filter(row => !byKey.has(row.taxNumberKey)).map(row => ({ taxNumber: row.taxNumber, name: row.name, lastSentAt: row.lastSentAt.toISOString() }))
}

/** What the last run didn't finish, of the clients they see. How many there are of all of them is its server's card's to say. */
export async function runStateFor(user: Actor, companyId: string): Promise<RunState | null> {
    const run = await runState(companyId)
    if (!run?.unfinished.length) return run
    const seen = new Set((await prisma.client.findMany({ where: { AND: [{ id: { in: run.unfinished.map(client => client.id) } }, seenClients(user)] }, select: { id: true } })).map(client => client.id))
    return { ...run, unfinished: run.unfinished.filter(client => seen.has(client.id)) }
}

/** The clients one may be matched to: those they see, in use, and without a tax number. */
export async function clientsToMatch(user: Actor, companyId: string) {
    return prisma.client.findMany({ where: { AND: [{ companyId, archivedAt: null, taxNumberKey: null }, seenClients(user)] }, select: { id: true, name: true, nameAr: true }, orderBy: [{ name: "asc" }, { id: "asc" }] })
}
