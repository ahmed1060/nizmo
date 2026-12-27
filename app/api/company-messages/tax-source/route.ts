import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { setTaxClaimsSource, taxClaimsSource } from "@/lib/services/client-message-template.service"
import { taxClaimsSourceSchema } from "@/lib/validations/client-message.schema"

/**
 * Where the company's clients' tax claims come from, on the Client portal
 * tab (TAX_SERVER_PLAN.md): the bookmark's file, or the office's tax server.
 * Read and changed by whoever holds client_messages.manage, for their own
 * company, or the one the Super Admin names.
 */
const actorOf = (session: any) => ({ id: session.user.id, name: session.user.name ?? "", role: session.user.role })

export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    return ApiResponse.success({ source: await taxClaimsSource(companyId) })
}, { permission: "client_messages.manage" })

export const PUT = withStandardHandler(async (req, session, json) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const validation = taxClaimsSourceSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success({ source: await setTaxClaimsSource(actorOf(session), companyId, validation.data.source) })
}, { permission: "client_messages.manage" })
