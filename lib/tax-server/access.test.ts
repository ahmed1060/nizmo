import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { mayTaxServer } from "./access"
import { maySetField, visibleSettingsTabs, type SettingsExposure } from "@/lib/company-settings-access"
import { PERMISSIONS } from "@/lib/permissions/catalogue"
import { BUILT_IN_GRANTS } from "@/lib/permissions/built-in"
import { encodeGrants } from "@/lib/permissions/grants"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

/** Who sets the office's tax server up (TAX_SERVER_PLAN.md): the Super Admin, or whoever holds Set up the tax server where the company sets its own up. */

const PORTAL = { hasCompanyManagement: true, hasHR: false, hasClientPortal: true } as any
const company = (over: Partial<SettingsExposure> = {}): SettingsExposure => ({ id: "c1", adminSettingsEnabled: false, adminSettingsTabs: [], package: PORTAL, ...over } as SettingsExposure)
const person = (grants: Record<string, string>, companyId = "c1") => ({ id: "u1", role: "EMPLOYEE", companyId, grants: encodeGrants(grants as any) }) as any
const superAdmin = { id: "s1", role: "SUPER_ADMIN", companyId: null } as any
const setsUp = person({ "tax.manage_server": "COMPANY", "tax.view": "COMPANY", "clients.view": "COMPANY" })
const messages = person({ "client_messages.manage": "COMPANY" })

describe("who sets the tax server up", () => {
    it("is the Super Admin alone, until the company may", () => {
        expect(mayTaxServer(superAdmin, company())).toBe(true)
        expect(mayTaxServer(setsUp, company())).toBe(false)
        expect(mayTaxServer(setsUp, company({ taxServerSetupByCompany: true }))).toBe(true)
        expect(mayTaxServer(messages, company({ taxServerSetupByCompany: true }))).toBe(false)
        expect(mayTaxServer(person({ "tax.manage_server": "COMPANY" }, "c2"), company({ taxServerSetupByCompany: true }))).toBe(false)
    })

    it("is nobody where the package has no client portal", () => {
        const without = company({ taxServerSetupByCompany: true, package: { hasCompanyManagement: true, hasHR: true } as any })
        for (const actor of [superAdmin, setsUp]) expect(mayTaxServer(actor, without)).toBe(false)
    })

    it("opens the Client portal tab for its holder only where there's something on it for them", () => {
        expect(visibleSettingsTabs(setsUp, company())).toEqual([])
        expect(visibleSettingsTabs(setsUp, company({ taxServerSetupByCompany: true }))).toEqual(["client_portal"])
        expect(visibleSettingsTabs(messages, company())).toEqual(["client_portal"])
    })

    it("is let by the Super Admin's switch, which nobody else may turn", () => {
        expect(maySetField(superAdmin, "client_portal", "taxServerSetupByCompany")).toBe(true)
        expect(maySetField(setsUp, "client_portal", "taxServerSetupByCompany")).toBe(false)
    })
})

describe("Set up the tax server", () => {
    it("is high-risk, for the whole company, and the built-in Admin's alone", () => {
        expect(PERMISSIONS["tax.manage_server"]).toEqual({ code: 138, module: "TAX_POSITION", scopes: ["COMPANY"], implies: ["tax.view"], highRisk: "Changes what clients see" })
        expect(BUILT_IN_GRANTS.ADMIN["tax.manage_server"]).toBe("COMPANY")
        for (const role of ["TEAM_LEADER", "EMPLOYEE"] as const) expect(BUILT_IN_GRANTS[role]["tax.manage_server"]).toBeUndefined()
        expect(en.perm_tax_manage_server).toBe("Set up the tax server: its code, moving it and revoking it")
        expect(ar.perm_tax_manage_server).toBe("إعداد خادم الضرائب: رمزه ونقله وإلغاؤه")
    })

    it("asks for the code before a pairing code is made, and not to revoke", () => {
        const route = (p: string) => readFileSync(`app/api/company-messages/server/${p}route.ts`, "utf8")
        for (const p of ["", "[id]/code/"]) expect(route(p)).toMatch(/if \(denied\) return denied\n\s+await assertStepUp\(session, "tax\.manage_server"\)/)
        expect(route("[id]/")).not.toContain("assertStepUp")
    })
})
