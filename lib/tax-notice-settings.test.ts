import { describe, expect, it } from "vitest"
import { automaticOf, mayChangeTaxNoticeSettings } from "./tax-notice-settings"

/** Who changes what reaches clients by itself (TAX_SERVER_BUILD_PLAN.md, Task 14). The company is the route's to check. */
describe("what reaches clients from the Tax Authority by itself", () => {
    const admin = { id: "a1", role: "ADMIN" }

    it("is changed by the owner, and by an Admin only while there's no owner", () => {
        expect(mayChangeTaxNoticeSettings(admin, [])).toBe(true)
        expect(mayChangeTaxNoticeSettings(admin, ["a1", "a2"])).toBe(true)
        expect(mayChangeTaxNoticeSettings(admin, ["a2"])).toBe(false)
    })

    it("is always the Super Admin's too, and nobody else's", () => {
        expect(mayChangeTaxNoticeSettings({ id: "s1", role: "SUPER_ADMIN" }, ["a2"])).toBe(true)
        for (const role of ["EMPLOYEE", "TEAM_LEADER", "CLIENT", null]) expect(mayChangeTaxNoticeSettings({ id: "e1", role }, [])).toBe(false)
        expect(mayChangeTaxNoticeSettings({ id: null, role: "ADMIN" }, [])).toBe(false)
    })

    it("is read from the company's own column for each kind", () => {
        expect(automaticOf({ taxLettersAutomatic: true, taxAlertsAutomatic: false, taxBellAutomatic: true })).toEqual({ LETTERS: true, ALERTS: false, BELL: true })
    })
})
