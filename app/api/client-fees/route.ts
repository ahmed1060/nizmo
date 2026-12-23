import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { createClientFee, listClientFees } from "@/lib/services/client-fee.service"

// Recurring client fees (LATER_CHANGES_PLAN.md §7.61). Who may see, add and
// approve them is checked in the service: "client_expenses.record" or
// "client_fees.approve" to keep them, "client_fees.approve" to approve, and
// "costs.delete_waiting" to see those pending (§7.66).
export const GET = withStandardHandler(async (req, session) => {
    const { searchParams } = new URL(req.url)
    const companyId = session.user.role === "SUPER_ADMIN" ? searchParams.get("companyId") : session.user.companyId
    if (!companyId) return ApiResponse.badRequest("Company selection required")
    return ApiResponse.success(await listClientFees(session.user, companyId))
})

export const POST = withStandardHandler(async (_req, session, json) => {
    const body = (json ?? {}) as Record<string, unknown>
    const result = await createClientFee(session.user, {
        clientId: body.clientId, amount: body.amount, purpose: body.purpose, nameEntryId: body.nameEntryId,
        everyMonths: body.everyMonths, dayOfMonth: body.dayOfMonth, start: body.start,
    })
    return ApiResponse.success(result, 201)
})
