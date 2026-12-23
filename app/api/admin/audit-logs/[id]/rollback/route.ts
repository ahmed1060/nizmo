import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { RollbackService } from "@/lib/services/rollback.service"

/**
 * Rolling back an act from its entry in the audit log (LATER_CHANGES_PLAN.md
 * §7.66), the Super Admin's alone: what it's about, as the dialog opens, and
 * doing it, with a reason and a code entered for it. Each refusal says why
 * (lib/api-errors.ts).
 */
export const GET = withStandardHandler(async (_req, session, _json, { params }) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden("Access denied")
    return ApiResponse.success(await RollbackService.preview(session, params.id))
})

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    if (session.user.role !== "SUPER_ADMIN") return ApiResponse.forbidden("Access denied")
    const body = (json ?? {}) as Record<string, unknown>
    await RollbackService.rollBack(session, params.id, { reason: body.reason, code: body.code, seenAt: body.seenAt })
    return ApiResponse.success({ rolledBack: true })
})
