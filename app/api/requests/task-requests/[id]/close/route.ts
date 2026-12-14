import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { closeTaskRequest } from "@/lib/services/task-request.service"
import { taskRequestError } from "@/lib/task-request-errors"
import { taskRequestClose } from "@/lib/task-request-values"

/** Close an approved request as Not created, with a reason (§7.50, the approved mockup). */
export const POST = withStandardHandler(async (_req, session, body, { params }) => {
    const parsed = taskRequestClose.safeParse(body)
    if (!parsed.success) return ApiResponse.badRequest("Validation Error", parsed.error.flatten())
    try {
        return ApiResponse.success(await closeTaskRequest(session.user, params.id, parsed.data.reason))
    } catch (error) {
        const response = taskRequestError(error)
        if (response) return response
        throw error
    }
}, { permission: "tasks.create" })
