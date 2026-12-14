import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"

/**
 * The Role dropdown has a name a screen reader can say. Found by running axe
 * on every page: on the employee profile, and in role change requests, which
 * are gone (LATER_CHANGES_PLAN.md §7.59), it was announced as an unnamed list.
 */
describe("a Role select", () => {
    it("is a Field's, named by the label on screen", () => {
        // A person's profile, since its part 4 (PR 194): the old dropdown,
        // named for screen readers alone, is gone.
        expect(readFileSync("components/profile/RoleFields.tsx", "utf8")).toContain("<Field label={t('role_label')} hint={hint} error={errors.roleId}>")
        // Add employee's too.
        expect(readFileSync("app/(dashboard)/dashboard/employees/new/page.tsx", "utf8")).toContain("<Field label={t('role_label')}>")
        expect(existsSync("components/RoleSelect.tsx")).toBe(false)
    })
})
