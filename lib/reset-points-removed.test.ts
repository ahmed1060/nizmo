import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { AUDIT_ACTIONS } from "@/lib/audit-codes"
import { BUILT_IN_GRANTS } from "@/lib/permissions/built-in"
import { PERMISSIONS, RETIRED, isPermission } from "@/lib/permissions/catalogue"
import { PERMISSION_GROUPS, namedPermissionKey } from "@/lib/permissions/matrix"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"

/**
 * Reset points, taken out of the app (LATER_CHANGES_PLAN.md §7.72, decided on
 * 24 December 2026): performance is seen over a period instead. Points,
 * ratings and what the audit log kept of past resets stay.
 */
const NAME = "requests.reset_points"

describe("Reset points", () => {
    it("is on no screen, and no route or service does it", () => {
        for (const file of ["app/api/users/[id]/reset-points/route.ts", "app/api/admin/maintenance/reset-points/route.ts"]) expect(existsSync(file), file).toBe(false)
        expect(readFileSync("app/(dashboard)/dashboard/employees/page.tsx", "utf8")).not.toMatch(/reset[-_]?points/i)
        expect(readFileSync("lib/services/user.service.ts", "utf8")).not.toMatch(/reset(All)?Points/)
    })

    it("is no longer a permission, for any role, and its code is never handed out again", () => {
        expect(isPermission(NAME)).toBe(false)
        expect(PERMISSION_GROUPS.flatMap(g => g.permissions) as string[]).not.toContain(NAME)
        for (const grants of Object.values(BUILT_IN_GRANTS)) expect(Object.keys(grants)).not.toContain(NAME)
        expect(RETIRED[NAME]).toBe(14)
        expect(Object.values(PERMISSIONS).map(p => p.code)).not.toContain(14)
    })

    it("still reads in words in the audit log, the permission and past resets", () => {
        expect(namedPermissionKey(NAME)).toBe("perm_requests_reset_points")
        for (const words of [en, ar]) for (const key of ["perm_requests_reset_points", "audit_action_RESET_USER_POINTS", "audit_action_RESET_ALL_POINTS"] as const) expect(words[key]).toBeTruthy()
        expect(AUDIT_ACTIONS).toEqual(expect.arrayContaining(["RESET_USER_POINTS", "RESET_ALL_POINTS"]))
    })

    it("is taken off every role and template by its migration, which touches nobody's points", () => {
        const sql = readFileSync("prisma/migrations/20270411000000_reset_points_removed/migration.sql", "utf8").replace(/^--.*$/gm, "")
        expect(sql).toContain(`DELETE FROM "RoleGrant" WHERE "permission" = 'requests.reset_points'`)
        expect(sql).toMatch(/UPDATE "Role" SET "version" = "version" \+ 1[^;]*FROM taken/)
        expect(sql).toMatch(/UPDATE "RoleTemplate"[\s\S]*e->>'permission' <> 'requests\.reset_points'/)
        expect(sql).not.toMatch(/"User"|totalDifficultyPoints|"WorkRating"|"AuditLog"/)
    })
})
