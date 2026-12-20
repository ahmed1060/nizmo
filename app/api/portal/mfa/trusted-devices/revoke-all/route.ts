import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { revokeClientTrustedDevices } from "@/lib/services/client-mfa.service"

export const POST = withStandardHandler(async (_req, session) => {
    await revokeClientTrustedDevices(prisma, session.user.id)
    return ApiResponse.success({ revoked: true })
}, { clientArea: true })
