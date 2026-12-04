import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TaskService } from "@/lib/services/task.service"

/**
 * Extending a task's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-2): the
 * service checks who and when; the refusals are said here, in the page's
 * language (§7.29).
 */
export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    try {
        return ApiResponse.success(await TaskService.extend(params.id, { days: json?.days, reason: json?.reason }, session))
    } catch (error: any) {
        switch (error.message) {
            case "TASK_NOT_FOUND": return ApiResponse.notFound("Task not found")
            case "ACCESS_DENIED": return ApiResponse.forbidden("You may not extend this task's deadline")
            case "EXTEND_DAYS_INVALID": return ApiResponse.refused(400, "Days run from 1 to 30", error.message)
            case "EXTEND_REASON_TOO_LONG": return ApiResponse.refused(400, "A reason can be up to 500 characters", error.message)
            case "NOT_PAST_DEADLINE": return ApiResponse.refused(409, "Its deadline hasn't passed yet", error.message)
            case "NOT_EXTENDABLE": return ApiResponse.refused(409, "Only a pending or in-progress task can be extended", error.message)
            case "TASK_CHANGED": return ApiResponse.refused(409, "The task changed meanwhile; please reload it", error.message)
        }
        throw error
    }
})
