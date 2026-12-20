import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { clientMfaRequired, setClientMfaRequired } from "@/lib/services/client-message-template.service"
import { taxUpdateEmailsSchema } from "@/lib/validations/client-message.schema"

export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    return ApiResponse.success({ on: await clientMfaRequired(companyId) })
}, { permission: "client_messages.manage" })

export const PUT = withStandardHandler(async (req, session, json) => {
    const companyId = messagesCompanyId(session.user, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const validation = taxUpdateEmailsSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success({ on: await setClientMfaRequired({ id: session.user.id, name: session.user.name ?? "", role: session.user.role }, companyId, validation.data.on) })
}, { permission: "client_messages.manage" })
