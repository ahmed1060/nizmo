import { prisma } from "@/lib/prisma"
import { RateLimiter } from "@/lib/api-utils"
import { isCode } from "@/lib/security-forms"
import { DEFAULT_STEP_UP_MINUTES, StepUpError } from "@/lib/step-up"
import { MfaService } from "@/lib/services/mfa.service"

/** Whoever is asked: a Super Admin, by their own account. */
export type CodeAsker = { id: string }

/**
 * An authenticator code entered for one act alone, as rolling back asks for
 * (LATER_CHANGES_PLAN.md §7.66): one entered earlier in the session doesn't
 * do, unlike the step-up confirmation (lib/step-up.ts). Its tries are counted
 * with that confirmation's, five in fifteen minutes, each before it's
 * checked, and a right one gives its try back. Something that isn't six
 * digits isn't a try. Without two-factor authentication, it's refused as a
 * high-risk action is, with the way to set it up.
 */
export async function assertFreshCode(who: CodeAsker, typed: unknown): Promise<void> {
    const account = await prisma.superAdmin.findUnique({ where: { id: who.id }, select: { mfaEnabled: true, mfaSecret: true } })
    if (!account?.mfaEnabled || !account.mfaSecret) throw new StepUpError("MFA_ENROL_REQUIRED", DEFAULT_STEP_UP_MINUTES)
    if (typeof typed !== "string" || !isCode(typed)) throw new Error("ROLLBACK_CODE_WRONG")
    const key = `step-up:${who.id}`
    const { limited, resetAt } = await RateLimiter.getLimitData(key, 5, 15 * 60 * 1000)
    if (limited) throw new Error("ROLLBACK_CODE_TRIES")
    if (!await MfaService.verifyStoredCode(account.mfaSecret, typed.trim())) throw new Error("ROLLBACK_CODE_WRONG")
    await RateLimiter.refund(key, resetAt)
}
