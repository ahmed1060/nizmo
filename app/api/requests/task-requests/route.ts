import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { TaskRequestService } from "@/lib/services/task-request.service"
import { taskRequestError } from "@/lib/task-request-errors"
import { taskRequestFields } from "@/lib/task-request-values"
import { sessionHasModule } from "@/lib/features/require"

export const POST = withStandardHandler(async (_req, session, body) => {
    if (!sessionHasModule(session, "TASKS") || !session.user.companyId) return ApiResponse.forbidden("Access denied")
    const parsed = taskRequestFields.safeParse(body)
    if (!parsed.success) return ApiResponse.badRequest("Validation Error", parsed.error.flatten())
    try {
        return ApiResponse.success(await TaskRequestService.submit(session.user, parsed.data), 201)
    } catch (error) {
        const response = taskRequestError(error)
        if (response) return response
        throw error
    }
}, { permission: "task_requests.create" })
