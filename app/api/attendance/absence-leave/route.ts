import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { companyHasModule } from "@/lib/services/company-package"
import { AttendanceAbsenceLeaveService } from "@/lib/services/attendance-absence-leave.service"
import { punchCompany, correctsPerson } from "@/lib/attendance/punch-access"
import { absenceLeaveSchema } from "@/lib/validations/attendance-request.schema"

/**
 * Turns somebody's absent day into approved leave (ATTENDANCE_PLAN.md §13.1):
 * for whoever holds both attendance.correct and dayoff.approve over them,
 * never one's own, in a company whose package has leave.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    const validation = absenceLeaveSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    const access = await punchCompany(session, validation.data.companyId)
    if ("denied" in access) return access.denied
    const person = await prisma.user.findFirst({ where: { id: validation.data.userId, companyId: access.companyId }, select: { id: true, teamLeaderId: true } })
    if (!person) return ApiResponse.notFound("That person wasn't found in this company.")
    const target = { companyId: access.companyId, userId: person.id, teamLeaderId: person.teamLeaderId }
    if (!correctsPerson(session, target) || !can(session.user, "dayoff.approve", target)) return ApiResponse.forbidden()
    if (!(await companyHasModule(access.companyId, "DAY_OFF"))) return ApiResponse.forbidden()
    const { userId, date, type, days, from, reason } = validation.data
    return ApiResponse.success(await AttendanceAbsenceLeaveService.mark(access.companyId, { userId, date, type, days, from, reason }, session.user.id), 201)
})
