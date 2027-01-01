import { withStandardHandler } from "@/lib/api-utils"
import { can, canCompanyWide } from "@/lib/permissions/can"
import { ApiResponse } from "@/lib/api-response"
import { AttendanceExceptionService } from "@/lib/services/attendance-exception.service"
import { FaceVerificationService } from "@/lib/services/face-verification.service"
import { punchCompany, visibilityFor, decidesFor, correctsCompany, correctsPerson } from "@/lib/attendance/punch-access"
import { isDateString, addDays } from "@/lib/attendance/calendar"

/**
 * What needs a decision between two dates (ATTENDANCE_PLAN.md §13.1), for
 * whoever sees other people's attendance: attendance.view_team, at its scope.
 * With `userId`, that person's alone, where the viewer sees them, and nothing
 * of what waits on the other tabs, which is everyone's.
 */
export const GET = withStandardHandler(async (req, session) => {
    const url = new URL(req.url)
    const access = await punchCompany(session, url.searchParams.get("companyId"))
    if ("denied" in access) return access.denied
    const visible = visibilityFor(session)
    if (visible.kind === "OWN") return ApiResponse.forbidden()
    const from = url.searchParams.get("from") ?? ""
    const to = url.searchParams.get("to") ?? ""
    if (!isDateString(from) || !isDateString(to) || to < from) return ApiResponse.badRequest("from and to must be dates, from first")
    if (to > addDays(from, 62)) return ApiResponse.badRequest("Ask for at most two months at a time")
    const userId = url.searchParams.get("userId") || null
    // Turning an absence into leave takes both: correcting their attendance, and approving their leave. One person's list offers it as everyone's does.
    const leave = (person: { userId: string; teamLeaderId: string | null }) => {
        const target = { companyId: access.companyId, userId: person.userId, teamLeaderId: person.teamLeaderId }
        return correctsPerson(session, target) && can(session.user, "dayoff.approve", target)
    }
    const out = await AttendanceExceptionService.list(access.companyId, { from, to, userId }, visible, userId ? { permissions: null, missing: null, unmatched: false, leave } : {
        permissions: decidesFor(session, "attendance.approve_permissions"),
        missing: decidesFor(session, "attendance.correct"),
        unmatched: correctsCompany(session, access.companyId),
        leave,
    })
    // What "Deduct all per policy" would take, for whoever corrects anyone (LATER_CHANGES_PLAN.md §7.85).
    const corrects = decidesFor(session, "attendance.correct")
    const deductible = corrects ? await AttendanceExceptionService.deductible(access.companyId, { from, to, userId }, corrects, session.user.id) : null
    // What a day cost is a share of that person's salary: theirs to see, and
    // others' only where salary.view reaches them — as on the days list
    // (review on #15). So is what a mission day pays (PR 287).
    const me = session.user.id
    const redact = <T extends { userId: string; teamLeaderId: string | null; deductionMinor: number | null; overtimeMinor: number | null; missionAllowanceMinor: number | null }>(rows: T[]) =>
        rows.map(d => d.userId === me || can(session.user, "salary.view", { companyId: access.companyId, userId: d.userId, teamLeaderId: d.teamLeaderId })
            ? d : { ...d, deductionMinor: null, overtimeMinor: null, missionAllowanceMinor: null })
    // Which leave an absence became, and what it took, is for whoever sees their leave; the rest see that it's leave.
    const seesLeave = (d: { userId: string; teamLeaderId: string | null }) =>
        d.userId === me || can(session.user, "dayoff.view", { companyId: access.companyId, userId: d.userId, teamLeaderId: d.teamLeaderId })
    // Re-verifications left undone (§9.5), counted for those who decide face verification; they open on its tab.
    const decidesFace = !userId && canCompanyWide(session.user, "attendance.approve_face") && can(session.user, "attendance.approve_face", { companyId: access.companyId })
    const faceOverdue = decidesFace ? (await FaceVerificationService.overdueReverifications(access.companyId)).filter(o => o.userId !== me).length : null
    return ApiResponse.success({
        ...out,
        deductible,
        counts: { ...out.counts, faceOverdue },
        decided: out.decided.map(d => (d.leave && !seesLeave(d) ? { ...d, leave: {} } : d)),
        late: redact(out.late), early: redact(out.early), absent: redact(out.absent), incomplete: redact(out.incomplete), overtime: redact(out.overtime),
    })
})
