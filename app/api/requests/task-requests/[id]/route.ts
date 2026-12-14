import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { TaskRequestService, taskRequestPrefill } from "@/lib/services/task-request.service"
import { taskRequestError } from "@/lib/task-request-errors"
import { taskRequestDecision } from "@/lib/task-request-values"

export const GET = withStandardHandler(async (_req, session, _body, { params }) => {
    const result = await TaskRequestService.read(session.user, params.id)
    if (!result) return ApiResponse.notFound("Task request not found")
    if (result.row.taskCreatedAt) return ApiResponse.refused(409, "A task has already been created for this request", "TASK_REQUEST_ALREADY_CREATED")
    if (result.row.closedAt) return ApiResponse.refused(409, "This request was closed as not created", "TASK_REQUEST_CLOSED")
    if (!result.mayCreate) return ApiResponse.refused(409, "This request is not ready for task creation", "TASK_REQUEST_NOT_READY")
    return ApiResponse.success(taskRequestPrefill(result.row))
}, { permission: "tasks.create" })

export const PATCH = withStandardHandler(async (_req, session, body, { params }) => {
    const parsed = taskRequestDecision.safeParse(body)
    if (!parsed.success) return ApiResponse.badRequest("Validation Error", parsed.error.flatten())
    try {
        return ApiResponse.success(await TaskRequestService.decide(session.user, params.id, parsed.data))
    } catch (error) {
        const response = taskRequestError(error)
        if (response) return response
        throw error
    }
}, { permission: "task_requests.approve" })
