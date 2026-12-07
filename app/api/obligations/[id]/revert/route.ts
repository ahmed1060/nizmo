import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { can } from "@/lib/permissions/can"
import { ObligationService } from "@/lib/services/obligation.service"

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    if (!can(session.user, "obligations.revert")) return ApiResponse.forbidden()
    try {
        const work = await ObligationService.revert(params.id, session, json)
        return ApiResponse.success(work)
    } catch (error) {
        if (error instanceof Error) {
            if (error.message === "OBLIGATION_NOT_FOUND") return ApiResponse.notFound("Obligation not found")
            if (error.message === "EXTEND_DAYS_INVALID") return ApiResponse.refused(400, "Days run from 1 to 30", error.message)
            if (error.message === "NOT_PAST_DEADLINE") return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
        }
        throw error
    }
})
