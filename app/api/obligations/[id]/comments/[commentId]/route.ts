import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ObligationCommentService } from "@/lib/services/obligation-comment.service"

/** A comment taken back, by its writer only (LATER_CHANGES_PLAN.md §7.33, 33d-1). */
export const DELETE = withStandardHandler(async (_req, session, _json, { params }) => {
    try {
        await ObligationCommentService.remove(params.id, params.commentId, session)
        return ApiResponse.success({ deleted: true })
    } catch (error: any) {
        if (error.message === "OBLIGATION_NOT_FOUND") return ApiResponse.notFound("Obligation not found")
        if (error.message === "ACCESS_DENIED") return ApiResponse.forbidden("You don't have access to this obligation")
        if (error.message === "COMMENT_NOT_FOUND") return ApiResponse.refused(404, "That comment isn't there any more", error.message)
        if (error.message === "NOT_YOUR_COMMENT") return ApiResponse.refused(403, "Only whoever wrote a comment may delete it", error.message)
        throw error
    }
})
