import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { SalaryAdvanceRefused, SalaryAdvanceService } from "@/lib/services/salary-advance.service"

/**
 * One salary advance: what may be approved, and deciding it, for the
 * company's own approvers (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452);
 * withdrawing one's own while it waits (step 3a, PR 449). Anyone else is
 * told it isn't there.
 */

/** What approving offers: the amount, what was asked, and asking's offer for them now. */
export const GET = withStandardHandler(async (_req, session, _json, context) => {
    const { id } = await context.params
    return ApiResponse.success(await SalaryAdvanceService.approval(id, session))
})

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 40) : "")

/** Approves it on the terms picked and how it's paid, or rejects it with why if someone said. */
export const PATCH = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    if (body.decision === "REJECT") {
        await SalaryAdvanceService.reject(id, session, typeof body.reason === "string" ? body.reason : null)
        return ApiResponse.success({ rejected: true })
    }
    if (body.decision !== "APPROVE") return ApiResponse.refused(400, "Say whether it's approved or rejected.", "SALARY_ADVANCE_DECISION_INVALID")
    try {
        await SalaryAdvanceService.approve(id, session, { months: text(body.months), first: text(body.first), payMethod: text(body.payMethod) })
        return ApiResponse.success({ approved: true })
    } catch (error) {
        if (!(error instanceof SalaryAdvanceRefused)) throw error
        // What's wrong under each field, or why it can't be approved now: the dialog reads what may be approved again.
        if (error.code === "SALARY_ADVANCE_INVALID") return ApiResponse.refused(400, "Some of what was picked isn't within what can be approved.", error.code, { errors: error.errors })
        if (error.code === "SALARY_ADVANCE_CLOSED") return ApiResponse.refused(409, "This salary advance can't be approved now.", error.code, { closed: error.closed })
        return ApiResponse.refused(409, "Salary advances aren't theirs now.", error.code)
    }
})

/** Withdraws one's own salary advance while it waits (step 3a, PR 449). */
export const DELETE = withStandardHandler(async (_req, session, _json, context) => {
    const { id } = await context.params
    if (session.user.role === "SUPER_ADMIN") return ApiResponse.notFound("Request not found.")
    await SalaryAdvanceService.withdraw(id, session.user.id)
    return ApiResponse.success({ withdrawn: true })
})
