import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { sessionHasModule } from "@/lib/features/require"
import { SalaryAdvanceManageService } from "@/lib/services/salary-advance-manage.service"

/**
 * Moving a salary advance's next installment to a later payroll month
 * (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454; DESIGN.md §5.5, Managing a
 * salary advance), from its card on the person's profile. For whoever holds
 * Manage salary advances at its company, never on their own
 * (SalaryAdvanceManageService.move); anyone else is told it isn't there.
 */
export const POST = withStandardHandler(async (_req, session, json, context) => {
    const { id } = await context.params
    if (!sessionHasModule(session, "PAYROLL")) return ApiResponse.forbidden()
    const body = (json ?? {}) as Record<string, unknown>
    // What the dialog showed of it, which the service compares with it now.
    const taken = typeof body.taken === "number" && Number.isInteger(body.taken) ? body.taken : -1
    const due = typeof body.due === "string" && body.due.length <= 7 ? body.due : ""
    const settled = typeof body.settled === "string" && body.settled.length <= 20 ? body.settled : null
    // What's left, as the dialog showed it (Codex review on PR 455).
    const left = typeof body.left === "number" && Number.isSafeInteger(body.left) ? body.left : -1
    await SalaryAdvanceManageService.move(id, session, { to: typeof body.to === "string" && body.to.length <= 7 ? body.to : "", taken, due, settled, left })
    return ApiResponse.success({ moved: true })
})
