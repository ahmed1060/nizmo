import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"

/**
 * Approving or rejecting one expense while it waits (LATER_CHANGES_PLAN.md
 * §7.25, step 25a), as far as Approve expenses reaches, one's own included.
 * `seenAt` is its last change as Review showed it: one changed meanwhile is
 * refused, so it's never decided unseen. A rejection needs its reason.
 */
export const POST = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    const seenAt = typeof body.seenAt === "string" ? body.seenAt : null
    if (body.decision === "APPROVE") {
        await ExpenseService.approve(id, session, seenAt)
        return ApiResponse.success({ approved: true })
    }
    if (body.decision === "REJECT") {
        await ExpenseService.reject(id, session, body.reason, seenAt)
        return ApiResponse.success({ rejected: true })
    }
    return ApiResponse.refused(400, "Say whether it's approved or rejected.", "EXPENSE_DECISION_INVALID")
})
