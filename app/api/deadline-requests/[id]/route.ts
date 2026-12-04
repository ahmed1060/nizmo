import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { DeadlineRequestService } from "@/lib/services/deadline-request.service"

/**
 * Deciding, or withdrawing, a request for more time (LATER_CHANGES_PLAN.md
 * §7.34, 34b-1; a task's, 34b-2), from the Requests page: `decision` is APPROVE, REJECT (with
 * a reason or none) or WITHDRAW. The service checks who and when; the
 * refusals are said here, in the page's language (§7.29).
 */
export const PATCH = withStandardHandler(async (_req, session, json, { params }) => {
    const decision = json?.decision
    try {
        if (decision === "WITHDRAW") return ApiResponse.success(await DeadlineRequestService.withdraw(params.id, session))
        if (decision !== "APPROVE" && decision !== "REJECT") return ApiResponse.refused(400, "A decision is APPROVE, REJECT or WITHDRAW", "INVALID_DECISION")
        return ApiResponse.success(await DeadlineRequestService.decide(params.id, { approve: decision === "APPROVE", reason: json?.reason }, session))
    } catch (error: any) {
        switch (error.message) {
            case "REQUEST_NOT_FOUND":
            case "OBLIGATION_NOT_FOUND":
            case "TASK_NOT_FOUND": return ApiResponse.notFound("Request not found")
            case "ACCESS_DENIED": return ApiResponse.forbidden("You may not decide this request")
            case "SELF_DECISION_FORBIDDEN": return ApiResponse.refused(403, "Your own request is decided by someone else", error.message)
            case "REQUEST_DECIDED": return ApiResponse.refused(409, "This request was already decided or withdrawn", error.message)
            case "EXTEND_REASON_TOO_LONG": return ApiResponse.refused(400, "A reason can be up to 500 characters", error.message)
            case "NOT_PAST_DEADLINE": return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
            case "NOT_EXTENDABLE": return ApiResponse.refused(409, "Only pending or in-progress work can be extended", error.message)
            case "OBLIGATION_CHANGED":
            case "TASK_CHANGED": return ApiResponse.refused(409, "It changed meanwhile; please reload it", error.message)
        }
        throw error
    }
})
