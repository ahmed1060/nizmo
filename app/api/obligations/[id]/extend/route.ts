import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ObligationService } from "@/lib/services/obligation.service"

/**
 * Extending an obligation's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-1):
 * the service checks who and when; the refusals are said here, in the page's
 * language (§7.29).
 */
export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    try {
        return ApiResponse.success(await ObligationService.extend(params.id, { days: json?.days, reason: json?.reason }, session))
    } catch (error: any) {
        switch (error.message) {
            case "OBLIGATION_NOT_FOUND": return ApiResponse.notFound("Obligation not found")
            case "ACCESS_DENIED": return ApiResponse.forbidden("You may not extend this obligation's deadline")
            case "EXTEND_DAYS_INVALID": return ApiResponse.refused(400, "Days run from 1 to 30", error.message)
            case "EXTEND_REASON_TOO_LONG": return ApiResponse.refused(400, "A reason can be up to 500 characters", error.message)
            case "NOT_PAST_DEADLINE": return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
            case "NOT_EXTENDABLE": return ApiResponse.refused(409, "Only a pending or in-progress obligation can be extended", error.message)
            case "OBLIGATION_CHANGED": return ApiResponse.refused(409, "It changed meanwhile; please reload it", error.message)
        }
        throw error
    }
})
