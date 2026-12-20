import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { revokeClientTrustedDevices } from "@/lib/services/client-mfa.service"

export const DELETE = withStandardHandler(async (_req, session, _json, { params }) => {
    const { count } = await revokeClientTrustedDevices(prisma, session.user.id, params.id)
    if (!count) return ApiResponse.notFound("Device not found")
    return ApiResponse.success({ id: params.id })
}, { clientArea: true })
