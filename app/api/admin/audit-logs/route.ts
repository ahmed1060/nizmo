export const dynamic = 'force-dynamic'

import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { RollbackService } from "@/lib/services/rollback.service"
import { parsePaging } from "@/lib/pagination"

export const GET = withStandardHandler(async (req, session) => {
    // 1. Auth Check: Super Admin only
    if (session.user.role !== 'SUPER_ADMIN') {
        return ApiResponse.forbidden("Access denied")
    }

    const { searchParams } = new URL(req.url)
    const { page, limit, skip } = parsePaging(searchParams, 20)

    const entityType = searchParams.get('entityType') || undefined
    const action = searchParams.get('action') || undefined
    const companyId = searchParams.get('companyId') || undefined
    const startDate = searchParams.get('startDate') || undefined
    const endDate = searchParams.get('endDate') || undefined
    const entityId = searchParams.get('entityId') || undefined
    const performedById = searchParams.get('performedById') || undefined

    try {
        const result = await AuditLogService.getMany(skip, limit, {
            entityType,
            action,
            companyId,
            startDate,
            endDate,
            entityId,
            performedById
        })
        // Whether each can be rolled back, as its item stands now (LATER_CHANGES_PLAN.md §7.66).
        const rollbacks = await RollbackService.statesOf(result.logs)
        return ApiResponse.success({
            data: result.logs.map(log => ({ ...log, rollback: rollbacks.get(log.id) ?? null })),
            total: result.total,
            page,
            totalPages: Math.ceil(result.total / limit)
        })
    } catch (error: any) {
        throw error
    }
})
