import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { AttendanceExceptionService } from "@/lib/services/attendance-exception.service"
import { punchCompany, decidesFor } from "@/lib/attendance/punch-access"
import { addDays, isDateString } from "@/lib/attendance/calendar"
import { acceptAllSchema } from "@/lib/validations/attendance-request.schema"

/**
 * Accepts at once what nobody reviewed of these dates (LATER_CHANGES_PLAN.md §7.85),
 * of everyone this person corrects: attendance.correct at its scope, never
 * their own, and at most the two months Exceptions shows at a time.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    const validation = acceptAllSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    const access = await punchCompany(session, validation.data.companyId)
    if ("denied" in access) return access.denied
    const corrects = decidesFor(session, "attendance.correct")
    if (!corrects) return ApiResponse.forbidden()
    const { from, to, userId } = validation.data
    if (!isDateString(from) || !isDateString(to) || to < from) return ApiResponse.badRequest("from and to must be dates, from first")
    if (to > addDays(from, 62)) return ApiResponse.badRequest("Ask for at most two months at a time")
    return ApiResponse.success(await AttendanceExceptionService.acceptAll(access.companyId, { from, to, userId }, corrects, session.user.id))
})
