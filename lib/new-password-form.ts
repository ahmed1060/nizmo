import type { TranslationKey } from '@/lib/translations'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/new-employee-form'
import { meetsPasswordRules } from '@/lib/password-rules'

/**
 * Change password's checks (UI_PLAN.md §5 step 5, the pages left), before
 * anything is sent: each under its field, in the reader's language. They were
 * toasts, typed into the page in both languages.
 *
 * The rules of a password someone chooses for themselves (lib/password-rules.ts,
 * LATER_CHANGES_PLAN.md §7.60), which the list under the field shows as
 * they're met: one line under the field says the list isn't all met, and the
 * list marks which. With `currentPassword`, on a form that asks for it, the
 * same password again is said too; elsewhere only the server can tell.
 */
export { PASSWORD_MAX, PASSWORD_MIN }

/** Its fields in the order they're in, for the first one wrong to take the focus. */
export const NEW_PASSWORD_FIELDS = ['newPassword', 'confirmPassword'] as const
export type NewPasswordField = (typeof NEW_PASSWORD_FIELDS)[number]

export function newPasswordErrors(typed: { newPassword: string; confirmPassword: string; currentPassword?: string }): Partial<Record<NewPasswordField, TranslationKey>> {
    const errors: Partial<Record<NewPasswordField, TranslationKey>> = {}
    if (!meetsPasswordRules(typed.newPassword)) errors.newPassword = 'password_rules_unmet'
    else if (typed.currentPassword && typed.newPassword === typed.currentPassword) errors.newPassword = 'password_same_as_current'
    if (typed.confirmPassword !== typed.newPassword) errors.confirmPassword = 'change_password_mismatch'
    return errors
}
