import { describe, it, expect } from "vitest"
import bcrypt from "bcryptjs"
import { ar } from "./translations/ar"
import { en } from "./translations/en"
import {
    PASSWORD_RULES, PASSWORD_RULE_WORDS, PasswordRulesError, brokenPasswordRules, meetsPasswordRules,
    passwordRulesMet, passwordRulesMistake, refusedPasswordRules,
} from "@/lib/password-rules"
import { assertOwnNewPassword } from "@/lib/new-password-check"
import { newPasswordErrors } from "@/lib/new-password-form"
import { KNOWN_REFUSALS } from "@/lib/api-errors"
import { REFUSALS_AR } from "@/lib/api-errors-ar"

/**
 * A password someone chooses for themselves (LATER_CHANGES_PLAN.md §7.60, the
 * owner's answers of 15 December): at least 8 characters, an English capital,
 * an English small letter, a number and a symbol, and not the password the
 * account has now. No rule about the email.
 */
describe("the rules", () => {
    it("are five, in the list's order, and the current password besides", () => {
        expect(PASSWORD_RULES).toEqual(["length", "upper", "lower", "number", "symbol"])
        expect(Object.keys(PASSWORD_RULE_WORDS)).toEqual([...PASSWORD_RULES, "notCurrent"])
    })

    it("name each one a password breaks", () => {
        expect(brokenPasswordRules("")).toEqual(["length", "upper", "lower", "number", "symbol"])
        expect(brokenPasswordRules("abcdefgh")).toEqual(["upper", "number", "symbol"])
        expect(brokenPasswordRules("ABCDEFG1!")).toEqual(["lower"])
        expect(brokenPasswordRules("Abcdefg!")).toEqual(["number"])
        expect(brokenPasswordRules("Abcdefg1")).toEqual(["symbol"])
        expect(brokenPasswordRules("Ab1!")).toEqual(["length"])
        expect(brokenPasswordRules("Nizmo-2026")).toEqual([])
    })

    it("count English letters only, as an Arabic letter has no capital", () => {
        expect(passwordRulesMet("كلمةسرية1!")).toMatchObject({ upper: false, lower: false, number: true, symbol: true })
    })

    it("take any of the keyboard's punctuation as a symbol, and a space isn't one", () => {
        for (const symbol of "!@#$%^&*()-_=+[]{};:'\",.<>/?\\|`~") expect(passwordRulesMet(`Abcdefg1${symbol}`).symbol, symbol).toBe(true)
        expect(passwordRulesMet("Abcdefg1 ").symbol).toBe(false)
    })

    it("stop at 72 characters, as every password in Nizmo does", () => {
        expect(meetsPasswordRules(`Aa1!${"a".repeat(68)}`)).toBe(true)
        expect(meetsPasswordRules(`Aa1!${"a".repeat(69)}`)).toBe(false)
    })

    it("are checked on the screens before anything is sent, with the current one where it's asked", () => {
        expect(newPasswordErrors({ newPassword: "abcdefgh", confirmPassword: "abcdefgh" })).toEqual({ newPassword: "password_rules_unmet" })
        expect(newPasswordErrors({ newPassword: "Nizmo-2026", confirmPassword: "Nizmo-2026" })).toEqual({})
        expect(newPasswordErrors({ newPassword: "Nizmo-2026", confirmPassword: "Nizmo-2026", currentPassword: "Nizmo-2026" })).toEqual({ newPassword: "password_same_as_current" })
    })
})

describe("the server's check of one's own", () => {
    const current = bcrypt.hashSync("Old-pass-1", 4)

    it("refuses the password the account has now, with any other rule it breaks", async () => {
        await expect(assertOwnNewPassword("Old-pass-1", current)).rejects.toMatchObject({ message: "PASSWORD_RULES", rules: ["notCurrent"] })
        await expect(assertOwnNewPassword("short", current)).rejects.toMatchObject({ rules: ["length", "upper", "number", "symbol"] })
        await expect(assertOwnNewPassword("New-pass-2", current)).resolves.toBeUndefined()
    })

    it("throws an error the handler knows, in both languages", () => {
        expect(new PasswordRulesError(["upper"])).toBeInstanceOf(Error)
        expect(KNOWN_REFUSALS.PASSWORD_RULES.status).toBe(400)
        expect(REFUSALS_AR.PASSWORD_RULES).toContain("٨")
    })
})

describe("the screens' reading of a refusal", () => {
    it("takes the rules it names, and only those it knows", () => {
        expect(refusedPasswordRules({ code: "PASSWORD_RULES", rules: ["upper", "made-up", "notCurrent"] })).toEqual(["upper", "notCurrent"])
        expect(refusedPasswordRules({ code: "CODE_WRONG" })).toBeNull()
        expect(refusedPasswordRules(null)).toBeNull()
    })

    it("says the same password again as that, and anything else as a rule not met", () => {
        expect(passwordRulesMistake(["notCurrent"])).toBe("password_same_as_current")
        expect(passwordRulesMistake(["upper", "notCurrent"])).toBe("password_rules_unmet")
    })

    it("has every line in both languages", () => {
        for (const key of [...Object.values(PASSWORD_RULE_WORDS), "password_rules_title", "password_rules_unmet", "password_same_as_current", "first_login_step_email", "first_login_step_password"] as const) {
            expect(en[key], key).toBeTruthy()
            expect(ar[key], key).toBeTruthy()
        }
    })
})
