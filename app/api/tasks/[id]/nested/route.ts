import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { finishNestedTask } from "@/lib/services/nested-task.service"
import { TaskService } from "@/lib/services/task.service"
import { createTaskSchema } from "@/lib/validations/task.schema"

export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    const validation = createTaskSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    const task = await TaskService.create(validation.data, session, params.id)
    return ApiResponse.success({ id: task.id }, 201)
}, {
    permission: "tasks.create",
    audit: { action: "CREATE_TASK", entityType: "TASK", getEntityId: result => result.id },
})

export const PATCH = withStandardHandler(async (_req, session, _json, { params }) => {
    const finishedAt = await finishNestedTask(params.id, session.user)
    return ApiResponse.success({ finishedAt })
}, { permission: "tasks.review" })
