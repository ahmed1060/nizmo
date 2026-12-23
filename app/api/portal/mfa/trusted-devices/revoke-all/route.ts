import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { removeClientTrustedDevices } from "@/lib/services/client-mfa.service"

export const POST = withStandardHandler(async (_req, session) => {
    await removeClientTrustedDevices(session.user.id)
    return ApiResponse.success({ revoked: true })
}, { clientArea: true })
