import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { ExpenseService } from "@/lib/services/expense.service"

/**
 * Paying one approved expense back (LATER_CHANGES_PLAN.md §7.25, 25b-1), by
 * whoever holds Pay expenses for it. GET says what Pay back offers: custody,
 * and how much its owner holds for nothing in particular. POST pays it, in
 * cash or from custody, part or all, the rest in cash. `seenAt` is its last
 * change as Pay back showed it: one changed meanwhile is refused.
 */
export const GET = withStandardHandler(async (_req, session, _json, context) => {
    const { id } = await context.params
    return ApiResponse.success(await ExpenseService.payBackFor(id, session))
})

export const POST = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    await ExpenseService.payBack(id, session, {
        way: body.way,
        fromCustody: body.fromCustody,
        seenRunning: typeof body.seenRunning === "number" && Number.isFinite(body.seenRunning) ? body.seenRunning : undefined,
        seenAt: typeof body.seenAt === "string" ? body.seenAt : null,
    })
    return ApiResponse.success({ paid: true })
})
