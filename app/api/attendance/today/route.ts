import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { punchCompany } from "@/lib/attendance/punch-access"
import { homeScope } from "@/lib/permissions/home"
import { attendanceNames } from "@/lib/services/attendance-today.service"
import { filterTimeZone } from "@/lib/services/filter-zone"

/**
 * Who came today, who's away and who hasn't punched yet: the names behind
 * Home's Attendance today (LATER_CHANGES_PLAN.md §7.74), as far as the
 * viewer's Home counts and attendance.view_team lets them see.
 */
export const GET = withStandardHandler(async (req, session) => {
    const access = await punchCompany(session, new URL(req.url).searchParams.get("companyId"))
    if ("denied" in access) return access.denied
    const names = await attendanceNames(session.user, access.companyId, await filterTimeZone(access.companyId), homeScope(session.user, "dashboard.attendance"))
    return names ? ApiResponse.success(names) : ApiResponse.forbidden()
})
