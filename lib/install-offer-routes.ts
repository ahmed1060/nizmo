import type { Session } from "next-auth"
import { ApiResponse } from "@/lib/api-response"
import { INSTALL_COOKIE, INSTALL_COOKIE_MAX_AGE, installCookie, isInstallChoice } from "@/lib/install-offer"

/**
 * Keeps what was chosen about installing the site, in the browser alone and
 * nowhere else (lib/install-offer.ts). The same for the company's people at
 * /api/install-offer and a client's at /api/portal/install-offer, as each
 * area's session reaches its own routes alone.
 */
export async function keepInstallChoice(_req: Request, _session: Session, json: unknown) {
    const choice = (json as { choice?: unknown } | null)?.choice
    if (!isInstallChoice(choice)) return ApiResponse.badRequest("Validation Error")
    const response = ApiResponse.success({ choice })
    response.cookies.set(INSTALL_COOKIE, installCookie(choice), { path: "/", maxAge: INSTALL_COOKIE_MAX_AGE, httpOnly: true, secure: true, sameSite: "lax" })
    return response
}
