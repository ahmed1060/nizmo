import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { UserService } from "@/lib/services/user.service"
import { verifyResourceAccess } from "@/lib/security"
import { suspensionPaySchema } from "@/lib/validations/user.schema"
import { suspensionRefusal } from "@/lib/suspension-response"

export const POST = withStandardHandler(async (req, session, json, { params }) => {
    const userId = params.id

    // 1. Company Isolation
    const hasAccess = await verifyResourceAccess(session, userId, 'USER')
    if (!hasAccess) return ApiResponse.forbidden("Access denied")

    const { status, suspensionPay } = json
    if (!status) return ApiResponse.badRequest("Status is required")
    const answer = suspensionPaySchema.nullish().safeParse(suspensionPay)
    if (!answer.success) return ApiResponse.badRequest("Validation Error", answer.error.format())

    try {
        const result = await UserService.updateStatus(userId, status, session, answer.data ?? null)
        return ApiResponse.success(result)
    } catch (error: any) {
        const suspension = suspensionRefusal(error)
        if (suspension) return suspension
        if (error.message === 'FORBIDDEN') return ApiResponse.forbidden("Access denied")
        if (error.message === 'USER_NOT_FOUND') return ApiResponse.notFound("User not found")
        if (error.message === 'INVALID_STATUS') return ApiResponse.badRequest("Invalid status")
        if (error.message === 'ADMIN_IS_SUPER_ADMINS') return ApiResponse.forbidden("Only the Super Admin acts on an Admin")
        if (error.message === 'LAST_ADMIN') return ApiResponse.badRequest("A company must keep at least one Admin at work. Give its Admin role to someone else first.")
        throw error
    }
})
