import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TaskPartService } from "@/lib/services/task-part.service"

// The part someone taken off a task in a transfer hands in, and what a
// reviewer decides about it (task transfer in place, PR 2):
// { action: "SUBMIT", note? } by that person; { action: "APPROVE" | "CLOSE",
// userId } or { action: "REJECT", userId, reason } by whoever may review
// their work. Someone taken off a task isn't on it any more, so the access
// check here is the service's own: the task's company, and being one of the
// people taken off it, or reviewing them.
export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    try {
        return ApiResponse.success(await TaskPartService.act(params.id, session, json))
    } catch (error: any) {
        if (error.message === 'TASK_NOT_FOUND') return ApiResponse.notFound("Task not found")
        if (error.message === 'ACCESS_DENIED') return ApiResponse.forbidden("Access Denied")
        if (error.message === 'SELF_REVIEW_FORBIDDEN') return ApiResponse.forbidden("You cannot decide on a task you work on or worked on")
        throw error
    }
})
