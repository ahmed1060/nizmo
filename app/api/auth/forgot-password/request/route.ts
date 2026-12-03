import { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { ApiResponse } from "@/lib/api-response"
import { resetHeldBack } from "@/lib/password-reset"
import { RateLimiter, getClientIp, withPageLanguage } from "@/lib/api-utils"
import { forgotPasswordRequestSchema } from "@/lib/validations/forgot-password.schema"
import { VerificationCodeService } from "@/lib/services/verification-code.service"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { clientAccountToReset } from "@/lib/client-password-reset"

// F-27, Phase 3.5: unauthenticated by necessity — this is how someone
// gets back in when they don't have a password to prove. Unlike
// mfa-recovery/request, no credential is required at all here, so this
// gets its own rate-limit bucket rather than sharing sign-in's count
// (lib/sign-in-lock.ts) — an anonymous caller spamming this against
// arbitrary emails would otherwise use up real people's sign-in tries
// for free.
// In the page's language, as the standard handler answers (LATER_CHANGES_PLAN.md §7.29, step 2).
export const POST = withPageLanguage(async (req: NextRequest) => {
    try {
        const json = await req.json().catch(() => null)
        const validation = forgotPasswordRequestSchema.safeParse(json)
        if (!validation.success) {
            // Said under the email, in the page's language (lib/sign-in-form.ts, resetRefusal).
            return ApiResponse.refused(400, "Validation Error", "NOT_AN_EMAIL")
        }

        const { email } = validation.data
        const ip = getClientIp(req.headers)

        const { limited, resetAt } = await RateLimiter.getLimitData(`password-reset:${ip}`, 5, 15 * 60 * 1000)
        if (limited) return resetHeldBack(resetAt)

        const superAdmin = await prisma.superAdmin.findUnique({ where: { email } })
        const user = superAdmin ? null : await prisma.user.findUnique({ where: { email } })
        const account = superAdmin || user
        // One of a client's people (CLIENT_PORTAL_PLAN.md §5.3, PR 333): only
        // where no person or Super Admin has the email, and only one whose
        // password is set. Their code is the same, with no owner kept: it's
        // found by its email, as every code is.
        const clientAccount = account ? null : await clientAccountToReset(email)

        // F-27: the response is identical whether or not this email matched
        // anything — same anti-enumeration reasoning as F-17/F-18 already
        // applied to login itself. A different response here (or surfacing a
        // rate-limit specifically on the code-issuing step below) would let
        // this endpoint be used to find out which emails have real accounts.
        if (account || clientAccount) {
            try {
                await VerificationCodeService.issue(
                    (account || clientAccount)!.email,
                    'PASSWORD_RESET',
                    superAdmin ? { superAdminId: superAdmin.id } : user ? { userId: user.id } : {}
                )
            } catch (error: any) {
                if (error.message !== 'RATE_LIMITED') throw error
                // Swallowed deliberately — see the comment above.
            }
        }

        return ApiResponse.success({ sent: true })
    } catch (error: any) {
        // This route is unauthenticated by design (see comment above), so
        // an unhandled failure here previously bubbled straight out as a
        // raw Next.js 500 with no logging at all — the worst of both
        // worlds. Log it (userId: null — no session to attribute to) and
        // return the same safe, ref-coded message every other surface does.
        if (isNextInternalError(error)) throw error
        console.error('Forgot-password request error:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/auth/forgot-password/request', method: 'POST' })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref))
    }
})
