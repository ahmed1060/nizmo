import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { clientsToMatch, notMatched } from "@/lib/services/tax-server-run.service"
import { matchClient } from "@/lib/services/tax-server-receive.service"

/**
 * The clients the office's tax server sent whose tax number no client here
 * has, and matching one (TAX_SERVER_PLAN.md): for whoever may update tax
 * positions, in their own company, or the one the Super Admin names.
 */
export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const [sent, clients] = await Promise.all([notMatched(companyId), clientsToMatch(session.user as any, companyId)])
    return ApiResponse.success({ sent, clients })
}, { permission: "tax.manage" })

const schema = z.object({ taxNumber: z.string().min(1).max(40), clientId: z.string().min(1) })

export const POST = withStandardHandler(async (req, session, json) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const validation = schema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success(await matchClient(session.user as any, companyId, validation.data))
}, { permission: "tax.manage" })
