import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { resolvePayrollScope, payrollScopeRefusal } from "@/lib/payroll-scope"
import { can } from "@/lib/permissions/can"
import { assertStepUp } from "@/lib/step-up"
import { EmploymentService } from "@/lib/services/employment.service"
import { suspendedDaysSchema } from "@/lib/validations/user.schema"

/**
 * Whether one person's suspended days in a month come out of pay, decided on
 * the Payroll page (LATER_CHANGES_PLAN.md §7.71), for that month alone. For
 * whoever saves its draft or approves it, as approving waits for it: by the
 * second, a high-risk one, with the code approving asks for. Refused once the
 * month's payroll is approved.
 */
export const POST = withStandardHandler(async (_req, session, json, { params }) => {
    const permission = can(session.user, "payroll.prepare") ? "payroll.prepare" : "payroll.approve"
    const scope = resolvePayrollScope(session.user, permission, json?.companyId, params.year, params.month)
    if (!scope.ok) return payrollScopeRefusal(scope)
    const input = suspendedDaysSchema.safeParse(json)
    if (!input.success) return ApiResponse.badRequest("Validation Error", input.error.format())
    if (permission === "payroll.approve") await assertStepUp(session, "payroll.approve")

    const { userId, deduct, days } = input.data
    try {
        const done = await EmploymentService.decideMonth({ companyId: scope.companyId, userId, year: scope.year, month: scope.month, answer: { deduct, days } }, session)
        return ApiResponse.success(done)
    } catch (error: any) {
        if (error.message === "USER_NOT_FOUND") return ApiResponse.notFound("User not found")
        if (error.message === "PAYROLL_MONTH_LOCKED") return ApiResponse.refused(409, "This month's payroll is approved, so its days stay as they were paid.", "PAYROLL_MONTH_LOCKED")
        if (error.message === "MONTH_NOT_BEGUN") return ApiResponse.refused(409, "Suspended days can be decided once their month begins.", "MONTH_NOT_BEGUN")
        if (error.message === "SUSPENDED_DAYS_CHANGED") {
            return ApiResponse.refused(409, "The number of suspended days has changed. Check it and confirm again.", "SUSPENDED_DAYS_CHANGED", { details: { days: error.days } })
        }
        throw error
    }
})
