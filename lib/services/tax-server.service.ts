import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { AuditLogService } from "./audit-log.service"
import { ENROLMENT_CODE_MINUTES, hashSecret, newEnrolmentCode, normaliseEnrolmentCode } from "@/lib/attendance/agent-credentials"
import { hasModule, resolveBundles, type PackageFacts } from "@/lib/features/bundles"
import { TaxServerAlerts } from "@/lib/services/tax-server-alerts"
import { notMatched, runState } from "@/lib/services/tax-server-run.service"
import { newTaxServerToken } from "@/lib/tax-server/credentials"
import { taxServerHealth } from "@/lib/tax-server/health"

/**
 * The office's tax server (TAX_SERVER_PLAN.md): Nizmo's program on a computer
 * in the office, which reads clients' tax portal accounts and sends what it
 * finds. Added, given a one-time code and revoked as a fingerprint agent is
 * (attendance-agent.service.ts), but a company has one at a time.
 *
 * Its company is its token's own: nothing it sends can name another. The tax
 * portal's passwords stay on the office's computer and are never sent.
 */

function fail(code: string): never {
    throw new Error(code)
}

async function actorOf(tx: Prisma.TransactionClient, actorId: string) {
    const superAdmin = await tx.superAdmin.findUnique({ where: { id: actorId }, select: { id: true } })
    return superAdmin ? { superAdminId: actorId } : { userId: actorId }
}

const codeExpiry = () => new Date(Date.now() + ENROLMENT_CODE_MINUTES * 60_000)

/** What a tax server's request carries once its token is checked. */
export type AuthenticatedTaxServer = { id: string; companyId: string; timeZone: string }
type Refused = { refused: "UNAUTHENTICATED" | "COMPANY_BANNED" | "CLIENT_PORTAL_NOT_INCLUDED" }

const COMPANY = {
    name: true, isBanned: true, timezone: true,
    package: { select: { hasCompanyManagement: true, hasHR: true, hasAttendanceTerminals: true, hasAttendanceMobile: true, hasClientPortal: true } },
} as const

/** Why nothing is taken for this company now, whatever the token or code. */
function refusedFor(company: { isBanned: boolean; package: PackageFacts }): Refused | null {
    if (company.isBanned) return { refused: "COMPANY_BANNED" }
    return hasModule(resolveBundles(company.package), "TAX_POSITION") ? null : { refused: "CLIENT_PORTAL_NOT_INCLUDED" }
}

const SHOWN = {
    id: true, name: true, status: true, codeExpiresAt: true, hostname: true, version: true,
    enrolledAt: true, lastHeardAt: true, lastRunAt: true, lastRunFailed: true, createdAt: true,
} as const
type Row = Prisma.TaxServerGetPayload<{ select: typeof SHOWN }>

/** As its card shows it: how it's doing, and when it last sent anything, which pairing isn't. */
const shown = (server: Row) => ({
    ...server,
    health: taxServerHealth(server, new Date()),
    lastSentAt: server.lastHeardAt && server.enrolledAt && server.lastHeardAt > server.enrolledAt ? server.lastHeardAt : null,
})

export class TaxServerService {
    /** The company's tax server, if it has one: a revoked one is gone from here. */
    static async current(companyId: string) {
        const server = await prisma.taxServer.findFirst({ where: { companyId, revokedAt: null }, select: SHOWN })
        if (!server) return null
        // Counted as its clients are today, not as the run left them.
        const run = await runState(companyId)
        return {
            ...shown({ ...server, lastRunFailed: run?.unfinished.length ?? 0 }),
            run: run && { updated: run.updated, unfinished: run.unfinished.length, notMatched: (await notMatched(companyId)).length },
        }
    }

    static async serverOf(id: string) {
        return prisma.taxServer.findUnique({ where: { id }, select: { id: true, companyId: true } })
    }

    /** A new one, waiting for its code. The code is returned once and never again. */
    static async create(companyId: string, name: string, actorId: string) {
        const trimmed = name.trim()
        if (!trimmed) fail("TAX_SERVER_NAME_REQUIRED")
        const code = newEnrolmentCode()
        try {
            const server = await prisma.$transaction(async tx => {
                const created = await tx.taxServer.create({
                    data: { companyId, name: trimmed, codeHash: hashSecret(code), codeExpiresAt: codeExpiry(), createdById: actorId },
                    select: SHOWN,
                })
                await AuditLogService.log("CREATE_TAX_SERVER", "TAX_SERVER", created.id, {
                    tx, ...(await actorOf(tx, actorId)), details: { companyId, name: trimmed },
                })
                return created
            })
            return { server: shown(server), code }
        } catch (error) {
            // The index that keeps one in a company, two added at once among them.
            if ((error as { code?: string }).code === "P2002" && await prisma.taxServer.count({ where: { companyId, revokedAt: null } })) fail("TAX_SERVER_EXISTS")
            throw error
        }
    }

    /**
     * A fresh code: the first ran out, or it's moving to another computer.
     * The one it's on keeps working until the code is used on the new one.
     */
    static async reissueCode(id: string, actorId: string) {
        const code = newEnrolmentCode()
        const server = await prisma.$transaction(async tx => {
            const current = await locked(tx, id)
            const updated = await tx.taxServer.update({ where: { id }, data: { codeHash: hashSecret(code), codeExpiresAt: codeExpiry() }, select: SHOWN })
            await AuditLogService.log("REISSUE_TAX_SERVER_CODE", "TAX_SERVER", id, {
                tx, ...(await actorOf(tx, actorId)), details: { companyId: current.companyId, name: current.name },
            })
            return updated
        })
        return { server: shown(server), code }
    }

    /** Revoked: its token and any code stop working now, and another may be added. What it sent stays. */
    static async revoke(id: string, actorId: string) {
        await prisma.$transaction(async tx => {
            const current = await locked(tx, id)
            await tx.taxServer.update({
                where: { id },
                data: { status: "REVOKED", revokedAt: new Date(), revokedById: actorId, codeHash: null, codeExpiresAt: null, tokenHash: null },
            })
            await TaxServerAlerts.stopped(tx, current.companyId)
            await AuditLogService.log("REVOKE_TAX_SERVER", "TAX_SERVER", id, {
                tx, ...(await actorOf(tx, actorId)), details: { companyId: current.companyId, name: current.name },
            })
        })
    }

    // --- the program's side -----------------------------------------------------

    /**
     * Exchanges a one-time code for a token. Every way a code can be wrong is
     * the same answer, so a guess learns nothing, and only one of two racing
     * with one code gets a token. The computer it was on before stops.
     */
    static async enrol(typed: string, about: { hostname?: string | null; version?: string | null }) {
        const code = normaliseEnrolmentCode(typed)
        if (!code) fail("ENROLMENT_CODE_INVALID")
        const codeHash = hashSecret(code)
        const token = newTaxServerToken()
        const now = new Date()
        const [hostname, version] = [about.hostname?.trim().slice(0, 200) || null, about.version?.trim().slice(0, 50) || null]
        return prisma.$transaction(async tx => {
            const server = await tx.taxServer.findUnique({ where: { codeHash }, select: { id: true, companyId: true, name: true, codeExpiresAt: true, company: { select: COMPANY } } })
            if (!server || !server.codeExpiresAt || server.codeExpiresAt <= now) fail("ENROLMENT_CODE_INVALID")
            const refused = refusedFor(server.company)
            if (refused) return refused
            const { count } = await tx.taxServer.updateMany({
                where: { id: server.id, codeHash },
                data: {
                    status: "ACTIVE", codeHash: null, codeExpiresAt: null, tokenHash: hashSecret(token),
                    enrolledAt: now, lastHeardAt: now, hostname, version,
                },
            })
            if (count === 0) fail("ENROLMENT_CODE_INVALID")
            await TaxServerAlerts.heard(tx, server.id)
            await AuditLogService.log("ENROL_TAX_SERVER", "TAX_SERVER", server.id, {
                tx, details: { companyId: server.companyId, name: server.name, hostname, version },
            })
            return { token, name: server.name, company: server.company.name }
        })
    }

    /**
     * The tax server a token belongs to, if it may send now: paired, not
     * revoked, its company not banned and still holding the client portal.
     * Its call is noted, which is what its silence is counted from.
     */
    static async authenticate(token: string): Promise<AuthenticatedTaxServer | Refused> {
        const server = await prisma.taxServer.findUnique({ where: { tokenHash: hashSecret(token) }, select: { id: true, companyId: true, status: true, company: { select: COMPANY } } })
        if (!server || server.status !== "ACTIVE") return { refused: "UNAUTHENTICATED" }
        const refused = refusedFor(server.company)
        if (refused) return refused
        // As the row is once this is saved: the daily check may have just told of its silence.
        const [heard] = await prisma.taxServer.updateManyAndReturn({ where: { id: server.id, status: "ACTIVE" }, data: { lastHeardAt: new Date() }, select: { alertedAt: true } })
        if (heard?.alertedAt) await prisma.$transaction(tx => TaxServerAlerts.heard(tx, server.id))
        return { id: server.id, companyId: server.companyId, timeZone: server.company.timezone }
    }
}

/** The row, held until the change is saved, so a code issued as it's revoked can't bring it back. */
async function locked(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "TaxServer" WHERE id = ${id} FOR NO KEY UPDATE`
    const server = await tx.taxServer.findUnique({ where: { id }, select: { companyId: true, name: true, revokedAt: true } }) ?? fail("TAX_SERVER_NOT_FOUND")
    if (server.revokedAt) fail("TAX_SERVER_REVOKED")
    return server
}
