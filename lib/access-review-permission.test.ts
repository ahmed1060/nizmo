import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { PERMISSIONS, CATALOGUE_VERSION } from "./permissions/catalogue"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { sideBarFor, type SideBarViewer } from "./side-bar"
import { stripComments } from "./strip-comments"
import { en } from "./translations/en"
import { ar } from "./translations/ar"

/**
 * Answering access reviews, a permission of its own (LATER_CHANGES_PLAN.md
 * §7.15; ROLES_PLAN.md §6.14): employees.review_access, where Assign roles
 * was. Every role with Assign roles is given it, so nothing changes until
 * it's unticked.
 */

const read = (path: string) => stripComments(readFileSync(path, "utf8"))
const MIGRATION = "prisma/migrations/20270127000000_access_review_permission/migration.sql"

describe("the permission", () => {
    it("is in Employees beside Assign roles, for the whole company, with See employees", () => {
        expect(PERMISSIONS["employees.review_access"]).toEqual({ code: 95, module: "EMPLOYEES", scopes: ["COMPANY"], implies: ["employees.view"] })
        // A new permission, so tokens reload once (CATALOGUE_VERSION); raised
        // again since, for locations.delete (PR 450).
        expect(CATALOGUE_VERSION).toBeGreaterThanOrEqual(16)
    })

    it("is the built-in Admin's, not a Team Leader's or an Employee's", () => {
        expect(BUILT_IN_GRANTS.ADMIN["employees.review_access"]).toBe("COMPANY")
        expect(BUILT_IN_GRANTS.TEAM_LEADER["employees.review_access"]).toBeUndefined()
        expect(BUILT_IN_GRANTS.EMPLOYEE["employees.review_access"]).toBeUndefined()
    })

    it("is named in both languages", () => {
        expect(en.perm_employees_review_access).toBe("Answer access reviews")
        expect(ar.perm_employees_review_access).toBe("الرد على مراجعات الصلاحيات")
    })

    it("isn't one of the permissions a review asks about", () => {
        expect(read("lib/services/access-review.service.ts")).toContain(`export const REVIEWED: readonly Permission[] = ["salary.view", "salary.edit", "payroll.approve", "employees.assign_role"]`)
    })
})

describe("given to the roles already there", () => {
    const sql = read(MIGRATION)

    it("gives it to every role holding Assign roles, at the company's scope", () => {
        expect(sql).toMatch(/INSERT INTO "RoleGrant" \("roleId", "permission", "scope"\)\s+SELECT g\."roleId", 'employees\.review_access', 'COMPANY'::"PermissionScope"\s+FROM "RoleGrant" g WHERE g\."permission" = 'employees\.assign_role'\s+ON CONFLICT \("roleId", "permission"\) DO NOTHING/)
    })

    it("has the holders of the roles it changes reload, and only those", () => {
        expect(sql).toMatch(/RETURNING "roleId"\s*\)\s*UPDATE "Role" SET "version" = "version" \+ 1, "updatedAt" = now\(\) WHERE "id" IN \(SELECT "roleId" FROM given\)/)
    })

    it("gives it to every role template naming Assign roles, once", () => {
        expect(sql).toContain(`jsonb_build_object('permission', 'employees.review_access', 'scope', 'COMPANY')`)
        expect(sql).toContain(`WHERE e->>'permission' = 'employees.assign_role'`)
        expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM jsonb_array_elements\(t\."grants"::jsonb\) e WHERE e->>'permission' = 'employees\.review_access'\)/)
    })
})

describe("Roles and access, taken out of the app (LATER_CHANGES_PLAN.md §7.59)", () => {
    const holds = (...permissions: string[]) => (p: string) => permissions.includes(p)

    it("has no page and no item in the side bar, for anyone", () => {
        expect(existsSync("app/(dashboard)/dashboard/roles-and-access")).toBe(false)
        expect(existsSync("lib/roles-and-access.ts")).toBe(false)
        const viewer = (...permissions: string[]): SideBarViewer => ({ superAdmin: false, can: holds(...permissions) as any, has: () => true, checkIn: false, companySettings: true, cashAdvances: false })
        const items = (v: SideBarViewer) => sideBarFor(v).flatMap(g => g.items)
        for (const p of ["employees.review_access", "employees.assign_role", "employees.request_role"]) {
            expect(items(viewer(p)) as string[], p).not.toContain("rolesAndAccess")
        }
    })

    it("leaves who may answer access reviews and give roles as it was: only the page went", () => {
        // The permissions themselves, and the Super Admin's own pages for both, stay.
        expect(read("lib/services/access-review.service.ts")).toContain('holdersOf("employees.review_access")')
        expect(existsSync("app/(dashboard)/dashboard/access-reviews/page.tsx")).toBe(true)
        expect(existsSync("app/(dashboard)/dashboard/role-change-requests/page.tsx")).toBe(true)
    })
})
