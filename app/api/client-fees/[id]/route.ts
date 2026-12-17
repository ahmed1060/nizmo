import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { changeClientFee, type FeeCommand } from "@/lib/services/client-fee.service"

const COMMANDS: FeeCommand[] = ["edit", "approve", "reject", "pause", "resume"]

// Edit, pause and resume need "client_expenses.record" or "client_fees.approve";
// approve and reject need "client_fees.approve". The service checks both.
export const PATCH = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    const body = (json ?? {}) as Record<string, unknown>
    const command = body.command as FeeCommand
    if (!COMMANDS.includes(command)) return ApiResponse.badRequest("Invalid action")
    return ApiResponse.success(await changeClientFee(session.user, id, command, {
        amount: body.amount, purpose: body.purpose, nameEntryId: body.nameEntryId,
        dayOfMonth: body.dayOfMonth, seenAt: body.seenAt,
    }))
})
