import { NextRequest } from "next/server"
import bcrypt from "bcryptjs"
import { prisma } from "@/lib/prisma"
import { ApiResponse } from "@/lib/api-response"
import { resetHeldBack } from "@/lib/password-reset"
import { RateLimiter, getClientIp, withPageLanguage } from "@/lib/api-utils"
import { unlockSignIn } from "@/lib/sign-in-lock"
import { forgotPasswordConfirmSchema } from "@/lib/validations/forgot-password.schema"
import { noBrowserTrusted } from "@/lib/services/trusted-device.service"
import { VerificationCodeService } from "@/lib/services/verification-code.service"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { clientAccountToReset, resetClientPassword } from "@/lib/client-password-reset"
import { sendClientSecurityNotice } from "@/lib/services/client-security-notice.service"
import { brokenPasswordRules, PASSWORD_RULES_CODE, PASSWORD_RULES_REFUSAL, type PasswordRuleOrCurrent } from "@/lib/password-rules"

/** A new password that breaks a rule, with the rules it broke for the screen to mark. */
const passwordRefused = (rules: PasswordRuleOrCurrent[]) => ApiResponse.refused(400, PASSWORD_RULES_REFUSAL, PASSWORD_RULES_CODE, { rules })

/** Whether the new password is the one the account has now. */
const sameAsCurrent = async (password: string, hash: string | null | undefined) => !!hash && await bcrypt.compare(password, hash)

// F-27, Phase 3.5. Applies to any account, including the protected
// SuperAdmin — resetting a forgotten password doesn't touch the
// delete/edit protections that account gets elsewhere; those are about
// the account's identity and existence, not proving you know its current
// password. Bonus side effect: receiving the code already proves control
// of the inbox, so this also satisfies a pending mustChangePassword and
// marks the email verified if it wasn't already — no reason to make
// someone go through a second, separate verification right after this.
// In the page's language, as the standard handler answers (LATER_CHANGES_PLAN.md §7.29, step 2).
export const POST = withPageLanguage(async (req: NextRequest) => {
    try {
        const json = await req.json().catch(() => null)
        const validation = forgotPasswordConfirmSchema.safeParse(json)
        if (!validation.success) {
            return ApiResponse.badRequest("Validation Error", validation.error.format())
        }

        const { email, code, newPassword } = validation.data
        const ip = getClientIp(req.headers)

        const { limited, resetAt } = await RateLimiter.getLimitData(`password-reset:${ip}`, 5, 15 * 60 * 1000)
        if (limited) return resetHeldBack(resetAt)

        // The rules that need nothing else, before the code is looked at, so
        // a right code isn't tried on a password that couldn't be set
        // (lib/password-rules.ts, LATER_CHANGES_PLAN.md §7.60).
        const broken = brokenPasswordRules(newPassword)
        if (broken.length) return passwordRefused(broken)

        // Checked, not yet used up: a new password that is the current one is
        // refused with the code still good, so the person types another
        // rather than asking for a new code.
        const codeId = await VerificationCodeService.check(email, 'PASSWORD_RESET', code)
        // Said under the code, in the page's language (lib/sign-in-form.ts, resetRefusal).
        if (!codeId) return ApiResponse.refused(400, "Invalid or expired code", "CODE_WRONG")

        const superAdmin = await prisma.superAdmin.findUnique({ where: { email } })
        const user = superAdmin ? null : await prisma.user.findUnique({ where: { email } })
        const account = superAdmin || user
        // One of a client's people (CLIENT_PORTAL_PLAN.md §5.3, PR 333): their
        // new password, as a person's is set below.
        if (!account) {
            const clientAccount = await clientAccountToReset(email)
            if (clientAccount && await sameAsCurrent(newPassword, clientAccount.password)) return passwordRefused(["notCurrent"])
            if (!(await VerificationCodeService.consume(codeId))) return ApiResponse.refused(400, "Invalid or expired code", "CODE_WRONG")
            if (!clientAccount || !(await resetClientPassword(clientAccount, newPassword))) return ApiResponse.notFound("Account not found")
            sendClientSecurityNotice(clientAccount, "password", req.url)
            return ApiResponse.success({ reset: true })
        }
        // Not the password the account has now, its code proving it's theirs
        // (lib/new-password-check.ts): said so with the code still good.
        if (await sameAsCurrent(newPassword, account.password)) return passwordRefused(["notCurrent"])
        // Used up now, once: of two at once, the second is told it's wrong.
        if (!(await VerificationCodeService.consume(codeId))) return ApiResponse.refused(400, "Invalid or expired code", "CODE_WRONG")

        // F-16/F-02: SuperAdmin and User hash at different bcrypt cost
        // factors elsewhere in this app (12 vs 10) — matched here rather than
        // picking one arbitrarily.
        const hashed = await bcrypt.hash(newPassword, superAdmin ? 12 : 10)
        const emailVerifiedAt = (account as any).emailVerifiedAt ?? new Date()
        // The account is signed out wherever it's signed in, too, at each
        // session's next check (lib/auth.ts): a session someone opened with
        // the old password stayed open after a reset. No browser it trusted
        // for two-factor stays trusted either (PR 580).

        if (superAdmin) {
            await prisma.superAdmin.update({
                where: { id: account.id },
                data: { password: hashed, mustChangePassword: false, emailVerifiedAt, sessionVersion: { increment: 1 }, trustedDevices: noBrowserTrusted() },
            })
        } else {
            await prisma.user.update({
                where: { id: account.id },
                data: { password: hashed, mustChangePassword: false, emailVerifiedAt, sessionVersion: { increment: 1 }, trustedDevices: noBrowserTrusted() },
            })
        }

        // Receiving the code proved the email is theirs, so a sign-in lock on
        // the account is lifted with it (lib/sign-in-lock.ts).
        await unlockSignIn(account.id)

        await AuditLogService.log('PASSWORD_RESET', superAdmin ? 'SUPER_ADMIN' : 'USER', account.id, {
            userId: user ? account.id : null,
            superAdminId: superAdmin ? account.id : null,
            details: { email },
        })

        return ApiResponse.success({ reset: true })
    } catch (error: any) {
        // Unauthenticated route — same reasoning as request/route.ts.
        if (isNextInternalError(error)) throw error
        console.error('Forgot-password confirm error:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/auth/forgot-password/confirm', method: 'POST' })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref))
    }
})
