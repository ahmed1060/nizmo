import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { runStateFor } from "@/lib/services/tax-server-run.service"
import { denyTaxServer } from "@/lib/tax-server/access"

/** What the tax server's last run didn't finish, client by client (TAX_SERVER_PLAN.md), for whoever may set it up. */
export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    const denied = await denyTaxServer(session, companyId)
    if (denied) return denied
    return ApiResponse.success({ run: await runStateFor(session.user as any, companyId!) })
})
