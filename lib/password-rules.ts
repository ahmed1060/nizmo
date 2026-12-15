import type { TranslationKey } from '@/lib/translations'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/new-employee-form'

/**
 * What a password someone chooses for themselves must have
 * (LATER_CHANGES_PLAN.md §7.60, the owner's answers of 15 December): at least
 * 8 characters, an English capital, an English small letter, a number and a
 * symbol, and it isn't the password the account has now. Written once, and
 * read by the server and the screens alike, so neither says yes where the
 * other says no.
 *
 * Wherever a person sets their own: the first sign-in and any change after
 * it, Forgot your password, and the client's area (its invitation, Change
 * password and Forgot your password). A password someone else sets for them
 * (Add employee, a profile, a temporary one, a new Super Admin) stays 8 to 72
 * characters only: it's temporary, changed at the next sign-in.
 *
 * "English" on purpose: an Arabic letter has no capital or small, so the
 * list says which letters it means. A symbol is any of the keyboard's
 * punctuation, as typed with the English keyboard: ! @ # $ % and the rest.
 */
export const PASSWORD_RULES = ['length', 'upper', 'lower', 'number', 'symbol'] as const
export type PasswordRule = (typeof PASSWORD_RULES)[number]
/** The one the server checks alone, as only it knows the password the account has. */
export type PasswordRuleOrCurrent = PasswordRule | 'notCurrent'

const TESTS: Record<PasswordRule, (password: string) => boolean> = {
    length: p => p.length >= PASSWORD_MIN,
    upper: p => /[A-Z]/.test(p),
    lower: p => /[a-z]/.test(p),
    number: p => /[0-9]/.test(p),
    // The printable ASCII that's neither a letter nor a digit nor a space.
    symbol: p => /[!-/:-@[-`{-~]/.test(p),
}

/** Each rule, met or not, in the order the list shows them. */
export function passwordRulesMet(password: string): Record<PasswordRule, boolean> {
    return Object.fromEntries(PASSWORD_RULES.map(rule => [rule, TESTS[rule](password)])) as Record<PasswordRule, boolean>
}

/** The rules a password breaks, in the list's order: none for one that may be set. */
export function brokenPasswordRules(password: string): PasswordRule[] {
    return PASSWORD_RULES.filter(rule => !TESTS[rule](password))
}

/** Whether a password may be set, as far as can be told without the one the account has. */
export function meetsPasswordRules(password: string): boolean {
    return password.length <= PASSWORD_MAX && brokenPasswordRules(password).length === 0
}

/** Each rule's line in the list under a new password. */
export const PASSWORD_RULE_WORDS: Record<PasswordRuleOrCurrent, TranslationKey> = {
    length: 'password_rule_length',
    upper: 'password_rule_upper',
    lower: 'password_rule_lower',
    number: 'password_rule_number',
    symbol: 'password_rule_symbol',
    notCurrent: 'password_rule_not_current',
}

/**
 * The server's refusal of a password that breaks a rule, in English as its
 * refusals are, with the rules broken by name beside it (`rules`), for the
 * screen to mark in its list.
 */
export const PASSWORD_RULES_REFUSAL = 'The new password must have at least 8 characters, an English capital letter, an English small letter, a number and a symbol, and be different from the current password.'
export const PASSWORD_RULES_CODE = 'PASSWORD_RULES'

/** Thrown where a password breaks a rule: its message is the code, `rules` what it broke. */
export class PasswordRulesError extends Error {
    readonly rules: PasswordRuleOrCurrent[]
    constructor(rules: PasswordRuleOrCurrent[]) {
        super(PASSWORD_RULES_CODE)
        this.rules = rules
    }
}

/** Throws PasswordRulesError where a password breaks one of the rules that need nothing else. */
export function assertPasswordRules(password: string): void {
    const broken = brokenPasswordRules(password)
    if (broken.length) throw new PasswordRulesError(broken)
}

/**
 * The rules the server said a password broke, from its answer, or null where
 * it didn't refuse the password for its rules. Only names it knows.
 */
export function refusedPasswordRules(answer: unknown): PasswordRuleOrCurrent[] | null {
    const body = (answer && typeof answer === 'object' ? answer : null) as { code?: unknown; rules?: unknown } | null
    if (body?.code !== PASSWORD_RULES_CODE) return null
    const named = Array.isArray(body.rules) ? body.rules.filter((rule): rule is PasswordRuleOrCurrent => typeof rule === 'string' && rule in PASSWORD_RULE_WORDS) : []
    return named
}

/** What a refusal for its rules says under the password: the current one again, or a rule not met. */
export function passwordRulesMistake(rules: readonly PasswordRuleOrCurrent[]): TranslationKey {
    return rules.length === 1 && rules[0] === 'notCurrent' ? 'password_same_as_current' : 'password_rules_unmet'
}
