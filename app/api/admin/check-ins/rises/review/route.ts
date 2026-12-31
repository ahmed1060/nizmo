import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { RefusalAlerts } from "@/lib/services/attendance-refusal-alerts"

const schema = z.object({ companyId: z.string().min(1).max(100) })

/**
 * A company's sudden rise in refused check-ins has been looked into
 * (ATTENDANCE_PLAN.md §13.4): its alert goes, for every Super Admin. One
 * another of them reviewed a moment before is answered the same.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden()
    const validation = schema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    // Whoever it is may be on either table, as for a flagged check-in's decision.
    const superAdmin = await prisma.superAdmin.findUnique({ where: { id: session.user.id }, select: { id: true } })
    const reviewed = await RefusalAlerts.review(validation.data.companyId, superAdmin ? { superAdminId: session.user.id } : { userId: session.user.id })
    return ApiResponse.success({ reviewed })
})
