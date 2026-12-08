import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { assertStepUp } from "@/lib/step-up"
import { can } from "@/lib/permissions/can"
import { changeClientExpense, clientExpenseCorrections, setClientExpenseCollection } from "@/lib/services/client-expense.service"

export const PATCH = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    const { command } = body
    if (command === "collect" || command === "uncollect") {
        if (!can(session.user, "charges.collect")) return ApiResponse.forbidden()
        await assertStepUp(session, "charges.collect")
        return ApiResponse.success(await setClientExpenseCollection(session.user, id, command === "collect", body.seenAt))
    }
    if (command !== "edit" && command !== "approve" && command !== "correct") return ApiResponse.badRequest("Invalid action")
    return ApiResponse.success(await changeClientExpense(session.user, id, command, {
        amount: body.amount, fee: body.fee, spentOn: body.spentOn, purpose: body.purpose, reason: body.reason,
        nameEntryId: body.nameEntryId, details: body.details, receiptUrl: body.receiptUrl, seenAt: body.seenAt, clientId: body.clientId,
    }))
})

export const GET = withStandardHandler(async (_req, session, _json, context) => {
    const { id } = await context.params
    return ApiResponse.success(await clientExpenseCorrections(session.user, id))
})
