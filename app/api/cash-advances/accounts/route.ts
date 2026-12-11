import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { cashAccountAction } from "@/lib/cash-accounts"
import { assertStepUp } from "@/lib/step-up"
import { parsePaging } from "@/lib/pagination"
import { CashAccountService } from "@/lib/services/cash-account.service"
import { CashAdvanceService } from "@/lib/services/cash-advance.service"

function companyOf(req: Request, user: { role: string; companyId?: string | null }) {
    const params = new URL(req.url).searchParams
    const companyId = user.role === "SUPER_ADMIN" ? params.get("companyId") : user.companyId
    if (!companyId) throw new Error("CASH_ADVANCE_COMPANY_REQUIRED")
    return { companyId, params }
}

export const GET = withStandardHandler(async (req, session) => {
    const { companyId, params } = companyOf(req, session.user)
    return ApiResponse.success(await CashAccountService.read(session.user, companyId, params.get("accountId"), parsePaging(params, 20)))
}, { permission: "cash_accounts.manage" })

export const POST = withStandardHandler(async (req, session, json) => {
    const { companyId } = companyOf(req, session.user)
    const parsed = cashAccountAction.safeParse(json)
    if (!parsed.success) throw new Error("CASH_ACCOUNT_INPUT_INVALID")
    await assertStepUp(session, "cash_accounts.manage")
    const input = parsed.data
    if (input.action === "reverse") {
        return ApiResponse.success(await CashAdvanceService.reverseAccountFunding(session, companyId, input.accountId, input.movementId, input.title))
    }
    return ApiResponse.success(await CashAccountService.manage(session, companyId, input))
}, { permission: "cash_accounts.manage" })
