import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ObligationCommentService } from "@/lib/services/obligation-comment.service"

/**
 * An obligation's comments (LATER_CHANGES_PLAN.md §7.33, 33d-1): read and
 * written by whoever may open it. The service checks who; the refusals are
 * said here, in the page's language (§7.29).
 */
function refusal(error: any) {
    if (error.message === "OBLIGATION_NOT_FOUND") return ApiResponse.notFound("Obligation not found")
    if (error.message === "ACCESS_DENIED") return ApiResponse.forbidden("You don't have access to this obligation")
    if (error.message === "COMMENT_TEXT_NEEDED") return ApiResponse.refused(400, "A comment needs words, up to 1000 characters", error.message)
    return null
}

export const GET = withStandardHandler(async (_req, session, _json, { params }) => {
    try {
        return ApiResponse.success(await ObligationCommentService.list(params.id, session))
    } catch (error: any) {
        const refused = refusal(error)
        if (refused) return refused
        throw error
    }
})

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    try {
        return ApiResponse.success(await ObligationCommentService.add(params.id, json?.text, session), 201)
    } catch (error: any) {
        const refused = refusal(error)
        if (refused) return refused
        throw error
    }
})
