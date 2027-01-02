import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ObligationService } from "@/lib/services/obligation.service"
import { editObligationDetailsSchema } from "@/lib/validations/obligation.schema"

export const PUT = withStandardHandler(async (_req, session, json, { params }) => {
    const details = editObligationDetailsSchema.safeParse(json)
    if (!details.success) return ApiResponse.badRequest("Invalid obligation details")
    try {
        return ApiResponse.success(await ObligationService.editDetails(params.id, details.data, session))
    } catch (error) {
        if (!(error instanceof Error)) throw error
        switch (error.message) {
            case "ACCESS_DENIED": return ApiResponse.forbidden("Access denied")
            case "OBLIGATION_NOT_FOUND": return ApiResponse.notFound("Obligation not found")
            case "OBLIGATION_CHANGED": return ApiResponse.refused(409, "It changed meanwhile; please reload it", error.message)
            case "OBLIGATION_DETAILS_LOCKED": return ApiResponse.refused(409, "This obligation is closed to edits", error.message)
            case "REPEAT_STOPPED": return ApiResponse.refused(409, "Its repeating was stopped, so how often it repeats can't be changed", error.message)
            case "DEADLINE_TOO_SOON": return ApiResponse.refused(400, "Deadline must be at least 3 hours from now", error.message)
            case "CLIENT_NOT_FOUND":
            case "CROSS_COMPANY_CLIENT_FORBIDDEN":
            case "CLIENT_ARCHIVED":
                return ApiResponse.refused(400, "This client cannot be used", error.message)
        }
        throw error
    }
})
