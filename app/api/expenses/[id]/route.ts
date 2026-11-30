import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"

/**
 * One expense, for whoever added it, while it waits (LATER_CHANGES_PLAN.md
 * §7.25, step 25a): changing it, checked as adding is, and withdrawing it.
 * Anyone else is told it isn't there.
 */

export const PATCH = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    const seenAt = typeof body.seenAt === "string" ? body.seenAt : null
    await ExpenseService.change(id, session, {
        amount: body.amount, spentOn: body.spentOn, purpose: body.purpose, nameEntryId: body.nameEntryId, details: body.details, receiptUrl: body.receiptUrl,
    }, seenAt)
    return ApiResponse.success({ changed: true })
})

export const DELETE = withStandardHandler(async (_req, session, _json, context) => {
    const { id } = await context.params
    await ExpenseService.withdraw(id, session)
    return ApiResponse.success({ withdrawn: true })
})
