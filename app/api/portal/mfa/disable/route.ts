import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CLIENT_PASSWORD_TRIES } from "@/lib/client-password-change"
import { clientMfaToken, disableClientMfa } from "@/lib/services/client-mfa.service"
import { disableMfaSchema } from "@/lib/validations/mfa.schema"

export const POST = withStandardHandler(async (req, session, json) => {
    const validation = disableMfaSchema.safeParse(json)
    if (!validation.success || validation.data.password.length > 256) return ApiResponse.badRequest("Validation Error")
    try {
        await disableClientMfa(session.user.id, await clientMfaToken(req), validation.data.password, req.url)
    } catch (error) {
        if (error instanceof Error && error.message === "INVALID_PASSWORD") return ApiResponse.forbidden("Incorrect password")
        if (error instanceof Error && error.message === "OWN_PASSWORD_TRIES") return ApiResponse.refused(429, CLIENT_PASSWORD_TRIES, error.message)
        throw error
    }
    return ApiResponse.success({ mfaEnabled: false })
}, { clientArea: true })
