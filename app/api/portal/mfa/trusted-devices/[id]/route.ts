import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { removeClientTrustedDevices } from "@/lib/services/client-mfa.service"

export const DELETE = withStandardHandler(async (_req, session, _json, { params }) => {
    if (!await removeClientTrustedDevices(session.user.id, params.id)) return ApiResponse.notFound("Device not found")
    return ApiResponse.success({ id: params.id })
}, { clientArea: true })
