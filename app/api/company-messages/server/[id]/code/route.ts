import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TaxServerService } from "@/lib/services/tax-server.service"
import { denyTaxServer } from "@/lib/tax-server/access"
import { assertStepUp } from "@/lib/step-up"

/**
 * A new one-time code for the tax server: the first ran out, or it's moving
 * to another computer. Asks for the step-up code, as adding it does.
 */
export const POST = withStandardHandler(async (_req, session, _json, { params }) => {
    const server = await TaxServerService.serverOf(params.id)
    if (!server) return ApiResponse.notFound("Tax server not found.")
    const denied = await denyTaxServer(session, server.companyId)
    if (denied) return denied
    await assertStepUp(session, "tax.manage_server")
    return ApiResponse.success(await TaxServerService.reissueCode(server.id, session.user.id))
})
