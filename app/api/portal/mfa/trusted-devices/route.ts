import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"

export const GET = withStandardHandler(async (_req, session) => {
    const devices = await prisma.trustedDevice.findMany({
        where: { clientAccountId: session.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { lastUsedAt: "desc" },
        select: { id: true, label: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    })
    return ApiResponse.success({ devices })
}, { clientArea: true })
