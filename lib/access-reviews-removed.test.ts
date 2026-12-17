import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { PERMISSIONS, RETIRED, RETIRED_CODES, isPermission, isRetired } from "@/lib/permissions/catalogue"
import { BUILT_IN_GRANTS } from "@/lib/permissions/built-in"
import { PERMISSION_GROUPS, namedPermissionKey } from "@/lib/permissions/matrix"
import { PAGES } from "@/lib/side-bar"
import { en } from "@/lib/translations/en"
import { ar } from "@/lib/translations/ar"

/**
 * Roles and access, access reviews, role change requests and role requests,
 * taken out of the app with their data (LATER_CHANGES_PLAN.md §7.59, decided
 * on 2026-12-14). Who may do what stays as it was: the permission engine,
 * roles, their grants and templates, and giving someone a role directly.
 */

const GONE = [
    "app/(dashboard)/dashboard/roles-and-access/page.tsx",
    "app/(dashboard)/dashboard/access-reviews/page.tsx",
    "app/(dashboard)/dashboard/role-change-requests/page.tsx",
    "app/api/access-reviews/route.ts",
    "app/api/access-reviews/settings/route.ts",
    "app/api/access-reviews/lines/[id]/route.ts",
    "app/api/cron/access-reviews/route.ts",
    "app/api/role-change-requests/route.ts",
    "app/api/role-change-requests/[id]/route.ts",
    "components/AccessReviews.tsx",
    "components/AccessReviewSetting.tsx",
    "components/RoleChangeRequests.tsx",
    "lib/services/access-review.service.ts",
    "lib/services/role-change-request.service.ts",
    "lib/roles-and-access.ts",
    "app/(dashboard)/dashboard/role-requests/page.tsx",
    "app/api/role-requests/route.ts",
    "app/api/role-requests/[id]/route.ts",
    "app/api/cron/role-requests/route.ts",
    "components/profile/RoleRequestDialog.tsx",
    "lib/services/role-request.service.ts",
]

const MIGRATION = readFileSync("prisma/migrations/20270330000000_access_reviews_removed/migration.sql", "utf8")

describe("what went", () => {
    it.each(GONE)("%s is gone", file => {
        expect(existsSync(file)).toBe(false)
    })

    it("leaves no side bar item for any of them, for anyone", () => {
        const source = readFileSync("lib/side-bar.ts", "utf8")
        for (const key of ["rolesAndAccess", "roleChanges", "accessReviews"]) {
            expect(Object.keys(PAGES)).not.toContain(key)
            expect(source).not.toContain(`'${key}'`)
        }
        for (const href of ["/dashboard/roles-and-access", "/dashboard/access-reviews", "/dashboard/role-change-requests"]) {
            expect(Object.values(PAGES).map(p => p.href)).not.toContain(href)
        }
    })

    it("runs no access review or role request job", () => {
        for (const file of ["vercel.json", "lib/services/job-heartbeat.service.ts"]) {
            expect(readFileSync(file, "utf8"), file).not.toMatch(/access-reviews|role-requests/)
        }
    })

    it("has no tables, settings or enums for them in the schema", () => {
        const schema = readFileSync("prisma/schema.prisma", "utf8")
        expect(schema).not.toMatch(/AccessReview|RoleChangeRequest|RoleRequest|accessReview|roleRequest/)
    })

    it("asks for no role: not from someone's profile, nor when adding someone, nor on Requests", () => {
        const sources = [
            "components/EmployeeProfileForm.tsx",
            "components/profile/ProfileView.tsx",
            "components/profile/RoleFields.tsx",
            "lib/profile-access.ts",
            "app/(dashboard)/dashboard/employees/new/page.tsx",
            "app/(dashboard)/dashboard/requests/RequestsClient.tsx",
            "app/(dashboard)/dashboard/requests/AttendanceDialogs.tsx",
            "lib/requests/feed.ts",
            "lib/requests/kinds.ts",
            "lib/services/user.service.ts",
            "app/api/roles/assignable/route.ts",
        ]
        for (const file of sources) {
            const source = readFileSync(file, "utf8")
            expect(source, file).not.toMatch(/request_role|role-requests|RoleRequest|roleRequest|changeRole === 'ask'|'assign' \| 'ask'/)
        }
        expect(readFileSync("lib/requests/kinds.ts", "utf8")).not.toMatch(/"role"/)
    })
})

const RETIRED_HERE = [
    ["employees.review_access", 95, "perm_employees_review_access", "Answer access reviews"],
    ["employees.request_role", 10, "perm_employees_request_role", "Request role changes"],
] as const

describe.each(RETIRED_HERE)("%s, retired", (name, code, key, words) => {
    it("is no longer a permission, and isn't offered in the matrix", () => {
        expect(isPermission(name)).toBe(false)
        expect(PERMISSION_GROUPS.flatMap(g => g.permissions) as string[]).not.toContain(name)
        for (const grants of Object.values(BUILT_IN_GRANTS)) expect(Object.keys(grants)).not.toContain(name)
    })

    it("keeps its code, never handed out again", () => {
        expect(isRetired(name)).toBe(true)
        expect(RETIRED[name]).toBe(code)
        expect(RETIRED_CODES).toContain(code)
        expect(Object.values(PERMISSIONS).map(p => p.code)).not.toContain(code)
    })

    it("is still named in words where a record kept it, as an audit log entry", () => {
        expect(namedPermissionKey(name)).toBe(key)
        expect(en[key]).toBe(words)
        expect(ar[key]).toBeTruthy()
    })
})

describe("the migration", () => {
    const BOTH = "('employees.review_access', 'employees.request_role')"

    it("takes both permissions off every role, and their holders reload their grants", () => {
        expect(MIGRATION).toContain(`DELETE FROM "RoleGrant" WHERE "permission" IN ${BOTH}`)
        expect(MIGRATION).toMatch(/UPDATE "Role" SET "version" = "version" \+ 1[^;]*FROM taken/)
    })

    it("takes them off every role template, keeping the rest of its grants", () => {
        expect(MIGRATION).toMatch(/UPDATE "RoleTemplate"[\s\S]*e->>'permission' NOT IN \('employees\.review_access', 'employees\.request_role'\)/)
        expect(MIGRATION).toContain("COALESCE((")
    })

    it("deletes their notices, and only theirs", () => {
        const types = MIGRATION.match(/DELETE FROM "Notification" WHERE "type" IN \(([^)]*)\)/)![1]
        expect(types.match(/'[A-Z_]+'/g)!.sort()).toEqual([
            "'ROLE_ACCESS_REVIEW'", "'ROLE_CHANGE_APPROVED'", "'ROLE_CHANGE_ASKED'", "'ROLE_CHANGE_DECLINED'",
            "'ROLE_CHANGE_DONE'", "'ROLE_CHANGE_FOR_SUPER_ADMIN'", "'ROLE_CHANGE_REJECTED'", "'ROLE_CHANGE_WAITING'",
        ])
        // An acting role's own notices stay: giving a role directly still sends them.
        expect(MIGRATION).not.toMatch(/ROLE_ACTING/)
    })

    it("forgets the two jobs' last runs", () => {
        expect(MIGRATION).toContain(`DELETE FROM "JobHeartbeat" WHERE "job" IN ('access-reviews', 'role-requests');`)
    })

    it("drops the four tables, the company's three settings and the enums", () => {
        for (const table of ["AccessReviewLine", "AccessReview", "RoleChangeRequest", "RoleRequest"]) {
            expect(MIGRATION).toContain(`DROP TABLE IF EXISTS "${table}";`)
        }
        for (const column of ["accessReviewEnabled", "accessReviewMonths", "accessReviewNextAt"]) {
            expect(MIGRATION).toContain(`DROP COLUMN IF EXISTS "${column}"`)
        }
        for (const type of ["AccessReviewDecision", "AccessReviewStatus", "RoleChangeRequestStatus", "RoleRequestStatus"]) {
            expect(MIGRATION).toContain(`DROP TYPE IF EXISTS "${type}";`)
        }
    })

    it("touches nothing else of the roles", () => {
        expect(MIGRATION).not.toMatch(/DROP TABLE IF EXISTS "(Role|RoleGrant|RoleTemplate|UserRole)"/)
        expect(MIGRATION).not.toMatch(/DELETE FROM "(Role|RoleTemplate|User)"/)
        expect(MIGRATION).not.toMatch(/assign_role/)
    })
})

describe("what stays", () => {
    it("keeps giving someone a role directly, and the Requests page's other kinds", () => {
        expect(isPermission("employees.assign_role")).toBe(true)
        expect(readFileSync("lib/profile-access.ts", "utf8")).toContain("role: can('employees.assign_role') && !own,")
        expect(readFileSync("app/api/roles/assignable/route.ts", "utf8")).toContain('can(session.user, "employees.assign_role")')
        expect(existsSync("app/(dashboard)/dashboard/requests/page.tsx")).toBe(true)
        const kinds = readFileSync("lib/requests/kinds.ts", "utf8")
        for (const kind of ["internal", "dayOff", "permission", "salaryAdvance"]) expect(kinds).toContain(`"${kind}"`)
    })

    it("keeps the Super Admin's role pages", () => {
        for (const file of [
            "app/(dashboard)/dashboard/super-admins/page.tsx",
            "app/(dashboard)/dashboard/who-can/page.tsx",
            "app/(dashboard)/dashboard/role-templates/page.tsx",
        ]) expect(existsSync(file), file).toBe(true)
    })
})
