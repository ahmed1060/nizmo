import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"

/**
 * Adding an expense (LATER_CHANGES_PLAN.md §7.25, step 25a; DESIGN.md §5.5,
 * Expenses): one's own, with Add own expenses, or one for someone of the
 * company, with Pay expenses. What's wrong is answered by its code, which
 * Add cost says under the field in the page's language.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    const body = (json ?? {}) as Record<string, unknown>
    try {
        const created = await ExpenseService.add(session, {
            amount: body.amount, spentOn: body.spentOn, purpose: body.purpose, receiptUrl: body.receiptUrl, forUserId: body.forUserId,
        })
        return ApiResponse.success(created, 201)
    } catch (error) {
        if ((error as Error)?.message === "FORBIDDEN") return ApiResponse.forbidden()
        throw error
    }
})
