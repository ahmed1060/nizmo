import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { clientMfaToken, confirmClientMfa } from "@/lib/services/client-mfa.service"
import { confirmMfaSchema } from "@/lib/validations/mfa.schema"

export const POST = withStandardHandler(async (req, session, json) => {
    const validation = confirmMfaSchema.safeParse(json)
    if (!validation.success || !/^[A-Z2-7]{32}$/.test(validation.data.secret)) {
        return ApiResponse.badRequest("Validation Error")
    }
    const { secret, code } = validation.data
    try {
        await confirmClientMfa(session.user.id, await clientMfaToken(req), secret, code, req.url)
    } catch (error) {
        if (error instanceof Error && error.message === "INVALID_CODE") return ApiResponse.badRequest("Invalid code — check the time on your device and try again")
        throw error
    }
    return ApiResponse.success({ mfaEnabled: true })
}, { clientArea: true, allowClientMfaSetup: true, rateLimit: { maxRequests: 10, windowMs: 60_000, key: "portal-mfa-confirm" } })
