import { randomBytes } from "crypto"
import { prisma } from "@/lib/prisma"
import { dayRange } from "@/lib/day-range"
import { DEFAULT_TIME_ZONE } from "@/lib/time"
import type { AuditChanges } from "@/lib/audit-changes"
import { companyOfEntry } from "./audit-company"

export interface AuditLogOptions extends AuditChanges {
    tx?: any
    userId?: string | null
    superAdminId?: string | null
    /**
     * The company it's about: named where the item is gone by now, as on
     * deleting it, and found otherwise (./audit-company.ts).
     */
    companyId?: string | null
    details?: any
    /** What else the act wrote or changed, for undoing it whole. */
    links?: { type: string; id: string }[]
    /** On a rollback's own entry, the one it undid (./rollback.service.ts). */
    rollbackOfId?: string
}

export class AuditLogService {
    /**
     * A short, human-shareable reference for an unexpected/system error.
     * Doubles as the AuditLog entry's entityId, so a super admin can paste
     * it straight into the existing "Entity ID" filter on
     * /dashboard/audit-logs and land directly on the full detail — no new
     * search UI needed.
     */
    static genErrorRef(): string {
        return randomBytes(4).toString('hex').toUpperCase()
    }

    /**
     * Logs the real detail of an unexpected failure (message, stack,
     * route, whoever was signed in) under a short reference code, and
     * returns that code so the caller can hand the user a safe, generic
     * message that still carries something concrete to report — see
     * friendlyErrorMessage(). Never throws itself: a failure here must
     * never mask the original error or break the response it's guarding.
     */
    static async logSystemError(params: {
        error: unknown
        route: string
        method?: string
        userId?: string | null
        superAdminId?: string | null
        extra?: Record<string, any>
    }): Promise<string> {
        const ref = this.genErrorRef()
        try {
            const err = params.error as any
            await this.log('SYSTEM_API_ERROR', 'SYSTEM', ref, {
                userId: params.userId || null,
                superAdminId: params.superAdminId || null,
                details: {
                    route: params.route,
                    method: params.method,
                    message: err?.message ?? String(err),
                    stack: typeof err?.stack === 'string' ? err.stack.slice(0, 2000) : undefined,
                    ...params.extra
                }
            })
        } catch (logError) {
            console.error('[AuditLogService] Failed to log system error', logError)
        }
        return ref
    }

    /** The one piece of UI text every "unexpected error" surface in the
     *  app should show — never the raw exception. */
    static friendlyErrorMessage(ref: string): string {
        return `We couldn't complete that action. Please try again — if it keeps happening, share this reference with your admin: ${ref}`
    }

    static async log(action: string, entityType: string, entityId: string, options: AuditLogOptions = {}) {
        const prismaClient = options.tx || prisma
        const companyId = options.companyId !== undefined
            ? options.companyId
            : await companyOfEntry(prismaClient, { entityType, entityId, userId: options.userId, details: options.details })
        return await prismaClient.auditLog.create({
            data: {
                action,
                entityType,
                entityId,
                userId: options.userId || null,
                superAdminId: options.superAdminId || null,
                companyId,
                details: options.details ?? undefined,
                // changesOf's (lib/audit-changes.ts), empty where the act changed no fields.
                before: options.before,
                after: options.after,
                links: options.links,
                rollbackOfId: options.rollbackOfId
            }
        })
    }

    static async getMany(skip: number, limit: number, filters: {
        entityType?: string,
        action?: string,
        companyId?: string,
        startDate?: string,
        endDate?: string,
        entityId?: string,
        performedById?: string
    } = {}) {
        const where: any = {}

        if (filters.entityType) where.entityType = filters.entityType

        if (filters.action) {
            // If it's a generic action (like CREATE, UPDATE, DELETE), use startsWith
            if (['CREATE', 'UPDATE', 'DELETE', 'SYSTEM'].includes(filters.action)) {
                where.action = { startsWith: `${filters.action}_` }
            } else {
                where.action = filters.action
            }
        }

        if (filters.entityId) where.entityId = filters.entityId

        if (filters.performedById) {
            where.OR = [
                { userId: filters.performedById },
                { superAdminId: filters.performedById }
            ]
        }

        if (filters.startDate || filters.endDate) {
            // A calendar day, as the date range picker sends, is the whole of
            // that day where the platform is, as every other list's is; it was
            // midnight UTC, so a range "to 3 November" left the 3rd out. A
            // moment, as the dashboard's System errors link sends, is that
            // moment (UI_PLAN.md §5 step 5, Operations part 2).
            const days = dayRange(filters.startDate, filters.endDate, DEFAULT_TIME_ZONE)
            where.createdAt = {}
            if (filters.startDate) where.createdAt.gte = days?.gte ?? new Date(filters.startDate)
            if (filters.endDate) where.createdAt.lte = days?.lte ?? new Date(filters.endDate)
        }

        if (filters.companyId) {
            // The company an entry names, whoever did it. One from before
            // entries named it (LATER_CHANGES_PLAN.md §7.66) is found as it
            // was, by who did it, until it's pruned. Beside the OR above.
            where.AND = [{ OR: [{ companyId: filters.companyId }, { companyId: null, user: { companyId: filters.companyId } }] }]
        }

        const [logs, total] = await Promise.all([
            prisma.auditLog.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    user: {
                        select: {
                            firstName: true,
                            lastName: true,
                            // For the page's language (LATER_CHANGES_PLAN.md §3.1, step 8t).
                            firstNameAr: true,
                            lastNameAr: true,
                            email: true,
                            role: true,
                            companyId: true
                        }
                    },
                    superAdmin: {
                        select: {
                            firstName: true,
                            lastName: true,
                            email: true
                        }
                    }
                }
            }),
            prisma.auditLog.count({ where })
        ])

        // Each entry's company by name, for a list of every company's: the one
        // it names, or on an older one that of whoever did it.
        const companyOf = (log: { companyId: string | null; user: { companyId: string | null } | null }) => log.companyId ?? log.user?.companyId ?? null
        const ids = [...new Set(logs.flatMap(log => companyOf(log) ?? []))]
        const companies = ids.length ? await prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, nameAr: true } }) : []
        const byId = new Map(companies.map(company => [company.id, company]))

        return {
            logs: logs.map(log => ({ ...log, company: byId.get(companyOf(log) ?? "") ?? null })),
            total
        }
    }
}
