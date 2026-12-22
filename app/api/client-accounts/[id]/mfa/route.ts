import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { assertRecentStepUp } from "@/lib/step-up"
import { resetClientMfa } from "@/lib/services/client-mfa.service"

export const DELETE = withStandardHandler(async (req, session, _json, { params }) => {
    await assertRecentStepUp(session)
    await resetClientMfa(session.user, params.id, req.url)
    return ApiResponse.success({ mfaEnabled: false })
}, { permission: "client_accounts.invite" })
