import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TaxServerService } from "@/lib/services/tax-server.service"
import { denyTaxServer } from "@/lib/tax-server/access"

/** Revokes the company's tax server (TAX_SERVER_PLAN.md): its token stops working at once. */
export const DELETE = withStandardHandler(async (_req, session, _json, { params }) => {
    const server = await TaxServerService.serverOf(params.id)
    if (!server) return ApiResponse.notFound("Tax server not found.")
    const denied = await denyTaxServer(session, server.companyId)
    if (denied) return denied
    await TaxServerService.revoke(server.id, session.user.id)
    return ApiResponse.success({ revoked: true })
})
