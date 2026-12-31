import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { PERMISSIONS, RETIRED } from "./permissions/catalogue"
import { MIGHTY_PLAN, planPart } from "./plan-part"

/** The plans that were files of their own until 31 December 2026, by the names the code still cites them by. */
const PLANS = [
    "LATER_CHANGES_PLAN.md", "THIRD_CHANGES_PLAN.md", "TAX_SERVER_PLAN.md", "TAX_SERVER_BUILD_PLAN.md", "FIRST_CHANGES_PLAN.md",
    "ATTENDANCE_PLAN.md", "CLIENTS_PLAN.md", "CLIENT_PORTAL_PLAN.md", "CLIENT_PORTAL_ROUND_2_PLAN.md", "CLIENT_PORTAL_ROUND_2_HANDOFF.md",
    "ROLES_PLAN.md", "REALTIME_PLAN.md", "UI_PLAN.md", "mobile/RELEASE_PLAN.md",
]

/**
 * Two of the plans are marked built, so they are read as the description of
 * what exists. Where they name a permission, a model or a phase, they say
 * what the code does (review on #1).
 */

const ROLES = planPart("ROLES_PLAN.md")
const ATTENDANCE = planPart("ATTENDANCE_PLAN.md")
const section = (doc: string, from: string, to: string) => doc.slice(doc.indexOf(from), doc.indexOf(to, doc.indexOf(from)))

describe("the one plan file", () => {
    it("has a part for each plan, and none of them is a file of its own", () => {
        for (const plan of PLANS) {
            expect(existsSync(plan), plan).toBe(false)
            expect(planPart(plan), plan).toMatch(/^# /)
        }
    })

    it("has the sections the code cites as headings, under the names it cites them by", () => {
        const all = readFileSync(MIGHTY_PLAN, "utf8")
        for (const cited of ["LATER_CHANGES_PLAN.md §7.77", "ROLES_PLAN.md §6.15", "ATTENDANCE_PLAN.md §10", "UI_PLAN.md §7.1"]) expect(all, cited).toMatch(new RegExp(`^#+ ${cited.replaceAll(".", "\\.")}\\b`, "m"))
    })
})

describe("the roles plan", () => {
    it("names only permissions the catalogue has, or had and retired, in its permission table", () => {
        const named = ROLES.split("\n").filter(l => l.startsWith("|")).flatMap(l => [...l.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map(m => m[1]))
        expect(named.filter(p => !(p in PERMISSIONS) && !(p in RETIRED))).toEqual([])
        // The three record rights (once the old Clients section's), not the one the first draft had.
        for (const p of ["records.contribute", "records.edit", "records.delete"]) expect(named).toContain(p)
    })

    it("lists every high-risk permission under step-up confirmation", () => {
        const stepUp = section(ROLES, "### 6.15", "- **Marked in the catalogue")
        const highRisk = Object.entries(PERMISSIONS).filter(([, d]) => (d as { highRisk?: string }).highRisk).map(([p]) => p)
        // 16 since PR 381: client_accounts.invite, and client_accounts.manage, split into it, still marked.
        // 18 since PR 382: salary_adjustments.add and .reverse, beside salary_adjustments.manage.
        // 16 since PR 386: client_accounts.manage and salary_adjustments.manage retired.
        // 17 since PR 425: employees.edit_contract_start.
        // 18 since PR 426: employees.set_owner.
        // 19 since PR 452: salary_advances.approve.
        // 20 since PR 454: salary_advances.manage.
        // 21 since LATER_CHANGES_PLAN.md §7.25: expenses.pay.
        // 22 since §7.48: cash_accounts.manage.
        // 23 since TAX_SERVER_PLAN.md: tax.manage_server.
        expect(highRisk.length).toBe(23)
        for (const p of highRisk) expect(stepUp, p).toContain(`\`${p}\``)
    })

    it("asks for two-factor set-up on first use, not at sign-in", () => {
        const stepUp = section(ROLES, "### 6.15", "## 7.")
        expect(stepUp).not.toMatch(/enrol at next sign-in/)
        expect(stepUp).toContain("MFA_ENROL_REQUIRED")
    })

    it("shows the models as built", () => {
        const model = section(ROLES, "## 5. Data model", "## 6. Screens")
        for (const gone of ["previousRoleId", "RoleAssignmentRequest", "isBuiltIn"]) expect(model).not.toContain(gone)
        for (const built of ["returnRoleId", "builtIn              UserRole?"]) expect(model).toContain(built)
        const schema = readFileSync("prisma/schema.prisma", "utf8")
        for (const name of ["model RoleTemplate", "model Role ", "model RoleGrant", "returnRoleId", "defaultRoleId"]) expect(schema).toContain(name)
        // Role requests, role change requests and access reviews are gone, their models with them (LATER_CHANGES_PLAN.md §7.59).
        for (const gone of ["model RoleRequest", "model RoleChangeRequest", "model AccessReview"]) {
            expect(model).not.toContain(gone)
            expect(schema).not.toContain(gone)
        }
    })
})

describe("the attendance plan", () => {
    it("says which phases are built", () => {
        const status = ATTENDANCE.slice(0, ATTENDANCE.indexOf("\n\n", ATTENDANCE.indexOf("Status:")))
        expect(status).not.toMatch(/Phase 0\s+onwards is not built/)
        expect(status).toContain("built through Phase 3b")
        for (const phase of ["Phase 0", "Phase 1", "Phase 2", "Phase 3 ", "Phase 3b"]) {
            expect(ATTENDANCE, phase).toMatch(new RegExp(`### ${phase.trim()} — .* — built \\(#`))
        }
        // Phase 4 is built part by part (§20): its heading names the parts that are, and isn't "built" yet.
        expect(ATTENDANCE).toMatch(/### Phase 4 — .* — parts 2 and 3 built in #277 to #280 and #282, part 4 in #290, part 5 in #291 to #295, part 6 in #296 to #299, part 7 in #300 to #303, part 8 in #304 to #306\n/)
        expect(ATTENDANCE).not.toMatch(/### Phase 4 — .* — (not built|built \(#)/)
    })
})
