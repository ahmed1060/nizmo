import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { SalaryService } from "@/lib/services/salary.service"
import { verifyResourceAccess, personTarget } from "@/lib/security"
import { can } from "@/lib/permissions/can"
import { daysError, fixedError, isAdjustmentUnit } from "@/lib/adjustment-form"
import { assertStepUp } from "@/lib/step-up"

export const POST = withStandardHandler(async (req, session, json, { params }) => {
    const userId = params.id
    if (!can(session.user, "salary_adjustments.add")) {
        return ApiResponse.forbidden()
    }

    const hasAccess = await verifyResourceAccess(session, userId, 'USER')
    if (!hasAccess) return ApiResponse.forbidden("Access denied")

    // Nobody adjusts their own pay (ROLES_PLAN.md §4.2, rule 5): asked of the
    // person, which can() refuses when it is the caller.
    const person = await personTarget(userId)
    if (!person || !can(session.user, "salary_adjustments.add", person)) {
        return ApiResponse.forbidden("You cannot adjust your own pay")
    }
    // A high-risk action: confirmed with a code within the hour (ROLES_PLAN.md §6.15).
    await assertStepUp(session, "salary_adjustments.add")

    const { amount, reason, unit = "DAYS" } = json ?? {}
    if (!isAdjustmentUnit(unit)) return ApiResponse.badRequest("Invalid adjustment unit")
    const amountError = unit === "EGP" ? fixedError : daysError
    if (typeof amount !== "number" || amountError(String(amount))) {
        if (unit === "EGP") return ApiResponse.badRequest("Invalid fixed EGP amount")
        return ApiResponse.badRequest("Invalid amount (1-1000)")
    }

    try {
        const adjustment = await SalaryService.addAdjustment(userId, 'DEDUCTION', amount, session, reason, undefined, unit)
        return ApiResponse.success({ id: userId, adjustmentId: adjustment.id })
    } catch (error: any) {
        if (error.message === "MONTH_CLOSED") return ApiResponse.badRequest("This payroll month has already been approved")
        console.error("Error adding deduction:", error)
        return ApiResponse.error("Failed to add deduction")
    }
})
