import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { clientMfaToken, trustClientBrowser } from "@/lib/services/client-mfa.service"
import { clientTrustedDeviceCookie } from "@/lib/services/trusted-device.service"

export const POST = withStandardHandler(async (req, session) => {
    const token = await trustClientBrowser(session.user.id, await clientMfaToken(req), req.headers.get("user-agent"))
    if (!token) return ApiResponse.forbidden()
    const response = ApiResponse.success({ trusted: true })
    response.cookies.set(clientTrustedDeviceCookie(session.user.id), token, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
        path: "/", maxAge: 30 * 24 * 60 * 60,
    })
    return response
}, { clientArea: true, rateLimit: { maxRequests: 5, windowMs: 120_000, key: "portal-mfa-trust" } })
