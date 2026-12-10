import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { can } from "@/lib/permissions/can"
import { TaskService } from "@/lib/services/task.service"
import { shapeTask } from "@/lib/permissions/shape"

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    if (!can(session.user, "tasks.revert")) return ApiResponse.forbidden()
    try {
        const work = await TaskService.revert(params.id, session, json)
        return ApiResponse.success(shapeTask(session.user, work))
    } catch (error) {
        if (error instanceof Error) {
            if (error.message === "TASK_NOT_FOUND") return ApiResponse.notFound("Task not found")
            if (error.message === "EXTEND_DAYS_INVALID") return ApiResponse.refused(400, "Days run from 1 to 30", error.message)
            if (error.message === "NOT_PAST_DEADLINE") return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
        }
        throw error
    }
})
