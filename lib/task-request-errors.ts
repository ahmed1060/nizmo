import { ApiResponse } from "@/lib/api-response"

export function taskRequestError(error: unknown) {
    if (!(error instanceof Error)) return null
    switch (error.message) {
        case "TASK_REQUEST_NOT_FOUND": return ApiResponse.refused(404, "Task request not found", error.message)
        case "TASK_REQUEST_CLIENT": return ApiResponse.refused(400, "Choose a client available to you", error.message)
        case "TASK_REQUEST_DECIDED": return ApiResponse.refused(409, "This task request has already been decided", error.message)
        case "TASK_REQUEST_NOT_READY": return ApiResponse.refused(409, "This request is not ready for task creation", error.message)
        case "TASK_REQUEST_ALREADY_CREATED": return ApiResponse.refused(409, "A task has already been created for this request", error.message)
        case "RECORD_NOT_FOUND": return ApiResponse.refused(404, "Record not found", error.message)
        case "RECORD_RENEWAL_OPEN": return ApiResponse.refused(409, "This record already has a renewal under way", error.message)
        case "TASK_REQUEST_CLOSED": return ApiResponse.refused(409, "This request was closed as not created", error.message)
    }
    return null
}
