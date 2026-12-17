import bcrypt from "bcryptjs"
import { brokenPasswordRules, PasswordRulesError, type PasswordRuleOrCurrent } from "@/lib/password-rules"

/**
 * The server's check of a password someone chooses for themselves
 * (lib/password-rules.ts): every rule, and that it isn't the password the
 * account has now, whose hash is given, temporary or not. Throws
 * PasswordRulesError naming every rule it breaks. Only after whoever asks
 * has shown the account is theirs (its current password, a temporary
 * password's session, or a code sent to its email): otherwise it would say
 * whether a guess is the password.
 */
export async function assertOwnNewPassword(password: string, currentHash: string | null | undefined): Promise<void> {
    const broken: PasswordRuleOrCurrent[] = brokenPasswordRules(password)
    if (currentHash && await bcrypt.compare(password, currentHash)) broken.push("notCurrent")
    if (broken.length) throw new PasswordRulesError(broken)
}
