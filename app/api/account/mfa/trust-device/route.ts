import type { NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { TrustedDeviceService, TRUSTED_DEVICE_COOKIE } from "@/lib/services/trusted-device.service"

// F-27, Phase 5: called by the client right after a login that actually
// completed an MFA challenge, only when "remember this device" was
// checked. authorize() itself can't set response cookies (it only
// returns a user object or throws), so issuing the cookie has to happen
// here, in a normal route handler with a real Response to attach it to.
// That the sign-in took a code, and just now, is checked here too, from the
// signed session: anyone signed in could trust their browser without one (PR 581).
export const POST = withStandardHandler(async (req) => {
    const session = await getToken({ req: req as NextRequest, secret: process.env.NEXTAUTH_SECRET })
    const token = await TrustedDeviceService.trustAfterCode(session, req.headers.get('user-agent'))
    if (!token) return ApiResponse.forbidden()

    const response = ApiResponse.success({ trusted: true })
    response.cookies.set(TRUSTED_DEVICE_COOKIE, token, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
    })
    return response
}, { allowEmployeeMobileSetup: true, rateLimit: { maxRequests: 5, windowMs: 120_000, key: "mfa-trust" } })
