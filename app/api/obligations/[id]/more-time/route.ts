import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { DeadlineRequestService } from "@/lib/services/deadline-request.service"

/**
 * Asking for more time on one's own obligation (LATER_CHANGES_PLAN.md §7.34,
 * 34b-1): the service checks who and when; the refusals are said here, in the
 * page's language (§7.29).
 */
export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    try {
        return ApiResponse.success(await DeadlineRequestService.ask(params.id, { days: json?.days, reason: json?.reason }, session))
    } catch (error: any) {
        switch (error.message) {
            case "OBLIGATION_NOT_FOUND": return ApiResponse.notFound("Obligation not found")
            case "ACCESS_DENIED": return ApiResponse.forbidden("You may not ask for more time on this obligation")
            case "EXTEND_DAYS_INVALID": return ApiResponse.refused(400, "Days run from 1 to 30", error.message)
            case "MORE_TIME_REASON_NEEDED": return ApiResponse.refused(400, "A reason of up to 500 characters is needed", error.message)
            case "NOT_PAST_DEADLINE": return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
            case "NOT_EXTENDABLE": return ApiResponse.refused(409, "Only a pending or in-progress obligation can be extended", error.message)
            case "MORE_TIME_ALREADY_ASKED": return ApiResponse.refused(409, "More time is already asked for on it", error.message)
        }
        // Asked twice at once: the one-waiting index refuses the second.
        if (error?.code === "P2002") return ApiResponse.refused(409, "More time is already asked for on it", "MORE_TIME_ALREADY_ASKED")
        throw error
    }
})
