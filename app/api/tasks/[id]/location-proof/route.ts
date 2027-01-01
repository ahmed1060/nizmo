import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { verifyResourceAccess } from "@/lib/security"
import { AttendanceChallengeService } from "@/lib/services/attendance-challenge.service"
import { TaskLocationSignService } from "@/lib/services/task-location-sign.service"

/**
 * A one-time number for the app's proof with a task's location
 * (LATER_CHANGES_PLAN.md §7.83). None while the check is off: the app then
 * asks neither Google nor Apple, and sends the location all the same.
 */
export const POST = withStandardHandler(async (_req, session, _json, { params }) => {
    if (!(await verifyResourceAccess(session, params.id, 'TASK'))) return ApiResponse.forbidden("Access denied")
    if (session.user.role === "SUPER_ADMIN" || !(await TaskLocationSignService.checksApp())) return ApiResponse.success({ nonce: null })
    const { nonce } = await AttendanceChallengeService.issue(session.user.id, "TASK_LOCATION")
    return ApiResponse.success({ nonce })
})
