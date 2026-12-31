import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "@/lib/strip-comments"

/**
 * No new decision by role name.
 *
 * What someone may do is can()'s — useCan() on a screen, grantFor() or
 * scopesToTeam() for how far it reaches — so that in Part B a custom role is
 * answered by its grants. A check that names ADMIN, TEAM_LEADER or EMPLOYEE
 * answers only for the built-in roles, and would quietly get every custom one
 * wrong.
 *
 * Some checks rightly name a role, and every one of them is listed below with
 * the reason. The list is a ratchet: a new role check fails here until it is
 * either rewritten as a permission question or added with its reason, in
 * review; a listed check that no longer exists fails too, so the list cannot
 * grow stale. SUPER_ADMIN on its own is not matched — the Super Admin stays
 * outside the permission system (ROLES_PLAN.md).
 */

/** Turning a role into its label, icon or colour. Presentation, not access. */
const LABEL = "label"
/**
 * About the person acted on, not the one acting: only an employee has a team
 * leader, an Admin is not assigned tasks by a Team Leader, an Admin's row has
 * no bonus button. These ask what somebody is.
 */
const THE_PERSON = "about the person acted on"
/**
 * The locked Admin role (ROLES_PLAN.md): only the Super Admin makes, edits or
 * removes an Admin; a lapsed subscription never locks out the company's Admin,
 * who must be able to renew; Admins have no personal history link. These are
 * about the role itself, which no custom role can become.
 */
const ADMIN_ROLE = "the locked Admin role"
/**
 * About the role being managed, not the person managing it: which built-in a
 * role is, and what a company's default role may be. The Super Admin edits
 * roles; these are the rules of the roles themselves.
 */
const THE_ROLE = "about the role being managed"

const ALLOWED: [file: string, line: string, why: string][] = [
    // Only an Admin is an owner, set by an Admin or the Super Admin, and an owner's role stays Admin (LATER_CHANGES_PLAN.md §7.3, PR 428).
    ["app/api/users/[id]/owner/route.ts", 'if (session.user.role !== "SUPER_ADMIN" && session.user.role !== "ADMIN") return ApiResponse.forbidden("Only an Admin or the Super Admin sets owners")', ADMIN_ROLE],
    ["lib/profile-access.ts", "setOwner: can('employees.set_owner') && !own && (superAdmin || viewer?.role === 'ADMIN') && person.role !== 'SUPER_ADMIN' && person.role !== '',", ADMIN_ROLE],
    ["lib/profile-access.ts", "addOwner: can('employees.set_owner') && !own && (superAdmin || viewer?.role === 'ADMIN') && person.role === 'ADMIN',", ADMIN_ROLE],
    // The company reports go to its owners, or its Admins while it has none, and nobody else is asked about (LATER_CHANGES_PLAN.md §7.73).
    ["lib/services/company-report.service.ts", 'if (user.role !== "ADMIN" || !user.id || !user.companyId) return false', ADMIN_ROLE],
    // Nobody but an Admin is ever sent one, so nobody else is asked about the switch for its email.
    ["lib/profile-access.ts", "companyReports: own && person.role === 'ADMIN',", ADMIN_ROLE],
    // The Owners list's Remove from owners, as a profile's (LATER_CHANGES_PLAN.md §7.3, step 3c, PR 429).
    ["app/(dashboard)/dashboard/owners/page.tsx", "const canRemove = (e: Owner) => !own(e) && can('employees.set_owner') && (isSuperAdmin || userRole === 'ADMIN')", ADMIN_ROLE],
    ["app/(dashboard)/dashboard/owners/page.tsx", "const actsOnOwners = isSuperAdmin || can('employees.edit') || (can('employees.set_owner') && userRole === 'ADMIN')", ADMIN_ROLE],
    ["lib/services/owner.service.ts", 'if (owner && (them?.role !== "ADMIN" || them.actingUntil !== null)) throw new OwnerRefused("OWNER_NOT_ADMIN")', THE_PERSON],
    ["lib/services/user.service.ts", "const leavesAdmin = regularUser.role === 'ADMIN' && updateData.role !== undefined && updateData.role !== 'ADMIN'", THE_PERSON],

    // An Admin has no leave credit, so none is carried for one (LATER_CHANGES_PLAN.md §7.82).
    ["lib/day-off-carry.ts", "export const carriesOver = (person: { status: string; role: string }) => person.status !== 'ARCHIVED' && person.status !== 'DELETED' && person.role !== 'ADMIN'", THE_PERSON],

    // app/api/tasks/bulk/route.ts
    ["app/api/tasks/bulk/route.ts", "if (['ADMIN', 'SUPER_ADMIN'].includes(user.role)) { isTaskValid = false; break }", THE_PERSON],


    // app/(dashboard)/dashboard/employees/new/page.tsx
    ["app/(dashboard)/dashboard/employees/new/page.tsx", "if (role === 'EMPLOYEE' && teamLeaderId) {", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/new/page.tsx", "const salaryShown = features.has('PAYROLL') && !['ADMIN', 'SUPER_ADMIN'].includes(role) && role !== ''", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/new/page.tsx", "const dayOffShown = features.has('DAY_OFF') && (role === 'EMPLOYEE' || role === 'TEAM_LEADER')", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/new/page.tsx", "{role === 'EMPLOYEE' && canAssignTeam && (", THE_PERSON],

    // app/(dashboard)/dashboard/employees/page.tsx
    ["app/(dashboard)/dashboard/employees/page.tsx", "const canEdit = (e: Employee) => can('employees.edit') && (e.role !== 'ADMIN' || isSuperAdmin)", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/page.tsx", "const notAdmin = e.role !== 'ADMIN'", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/page.tsx", "const checkbox = (e: Employee) => canAssignTeams && e.role === 'EMPLOYEE'", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/page.tsx", "const teamOf = (e: Employee) => e.role !== 'EMPLOYEE'", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/page.tsx", "const points = (e: Employee) => e.role === 'ADMIN' ? null : <span className=\"ui-chip\">{countOf(t, locale, e.totalDifficultyPoints || 0, 'pts')}</span>", THE_PERSON],
    ["app/(dashboard)/dashboard/employees/page.tsx", "...(e.role === 'EMPLOYEE' ? [{ icon: UsersThreeIcon, text: teamOf(e) }] : []),", THE_PERSON],

    // app/(dashboard)/dashboard/all-users/page.tsx — an Admin isn't scored, as on the Employees list
    ["app/(dashboard)/dashboard/all-users/page.tsx", "const points = (p: Person) => p.role === 'ADMIN' ? null : <span className=\"ui-chip\">{countOf(t, locale, p.totalDifficultyPoints || 0, 'pts')}</span>", THE_PERSON],


    // lib/services/assignee-guard.ts
    ["lib/services/assignee-guard.ts", "if (assignees.some(a => [\"ADMIN\", \"SUPER_ADMIN\"].includes(a.role))) {", THE_PERSON],

    // lib/services/employment.service.ts
    ["lib/services/employment.service.ts", "rehome = user.role === \"TEAM_LEADER\" ? await TeamHandOff.unassignRemaining(tx, user.id) : null", THE_PERSON],

    // lib/services/role-assignment.service.ts — rule 8: a company keeps someone at work on its built-in Admin role
    ["lib/services/role-assignment.service.ts", "if (!user?.roleId || user.assignedRole?.builtIn !== \"ADMIN\") return", ADMIN_ROLE],
    // …and only the Super Admin acts on an Admin (role, status, contract, deletion)
    ["lib/services/role-assignment.service.ts", "if (target.role === \"ADMIN\" && actor.role !== \"SUPER_ADMIN\") throw new Error(\"ADMIN_IS_SUPER_ADMINS\")", ADMIN_ROLE],
    // …and nobody but the Super Admin takes over an Admin's account (mayTakeOver)
    ["lib/services/role-assignment.service.ts", "if (target.role === \"ADMIN\" || target.role === \"SUPER_ADMIN\") throw new Error(\"ADMIN_IS_SUPER_ADMINS\")", ADMIN_ROLE],
    // returning from an acting role: only an employee has a team leader
    ["lib/services/role-assignment.service.ts", "...(next.role !== \"EMPLOYEE\" ? { teamLeaderId: null } : {}),", THE_PERSON],
    // rule 2: only the Super Admin hands out an ADMIN-based role
    ["lib/services/role-assignment.service.ts", "if (role.baseRole === \"ADMIN\" || role.baseRole === \"SUPER_ADMIN\") return \"FORBIDDEN_ROLE_ASSIGNMENT\"", THE_ROLE],
    // with no default set, a new account starts on the built-in Employee
    ["lib/services/role-assignment.service.ts", "const defaultId = company?.defaultRoleId ?? roles.find(r => r.builtIn === \"EMPLOYEE\")?.id ?? null", THE_ROLE],

    // lib/services/role.service.ts — the rules of roles themselves (§4.2 rule 7, §4.3, §6.4)
    ["lib/services/role.service.ts", "const isLocked = before.builtIn === \"ADMIN\"", ADMIN_ROLE],
    ["lib/services/role.service.ts", "if (rebases && input.baseRole === \"ADMIN\" && before.isDefault) throw new Error(\"DEFAULT_ROLE_ADMIN\")", THE_ROLE],
    ["lib/services/role.service.ts", "if (role.baseRole === \"ADMIN\") throw new Error(\"DEFAULT_ROLE_ADMIN\")", THE_ROLE],
    ["lib/services/role.service.ts", "isDefault: defaultRoleId ? role.id === defaultRoleId : role.builtIn === \"EMPLOYEE\",", THE_ROLE],
    ["lib/services/role.service.ts", "locked: role.builtIn === \"ADMIN\",", ADMIN_ROLE],

    // lib/services/user.service.ts
    ["lib/services/user.service.ts", "if ((newUserRole === 'ADMIN' || newUserRole === 'SUPER_ADMIN') && userRole !== 'SUPER_ADMIN') {", ADMIN_ROLE],
    // an ordinary new account (the kind the form defaults to) starts on the company's default role
    ["lib/services/user.service.ts", "if (!roleId && newUserRole === 'EMPLOYEE') return RoleAssignmentService.defaultFor(prisma, targetCompanyId)", THE_ROLE],
    ["lib/services/user.service.ts", "const nameByRequest = isSelf && !!regularUser && ['EMPLOYEE', 'TEAM_LEADER'].includes(regularUser.role)", THE_PERSON],
    ["lib/services/user.service.ts", "if (['ADMIN', 'SUPER_ADMIN'].includes(targetRole) && !isSelf && userRole === 'SUPER_ADMIN') {", ADMIN_ROLE],
    ["lib/services/user.service.ts", "if ((role === 'ADMIN' || role === 'SUPER_ADMIN') && userRole !== 'SUPER_ADMIN') {", ADMIN_ROLE],

    // lib/team-assignment.ts
    ["lib/team-assignment.ts", "if (target.role !== \"EMPLOYEE\") {", THE_PERSON],
    ["lib/team-assignment.ts", "if (leader.role !== \"TEAM_LEADER\") {", THE_PERSON],
    ["lib/team-assignment.ts", "return nextRole !== \"EMPLOYEE\"", THE_PERSON],
    ["lib/team-assignment.ts", "if (current.role !== \"TEAM_LEADER\") return false", THE_PERSON],
    ["lib/team-assignment.ts", "if (next.role !== undefined && next.role !== \"TEAM_LEADER\") return true", THE_PERSON],

    // lib/billing/state.ts
    ["lib/billing/state.ts", "if (role === 'SUPER_ADMIN' || role === 'ADMIN') return false", ADMIN_ROLE],
    // components/SubscriptionNote.tsx: a trial's note and grace's are the
    // company's Admins' alone, who renew it and whom billing/state.ts never
    // locks out (FIRST_CHANGES_PLAN.md §3, PR 359).
    ["components/SubscriptionNote.tsx", "if (viewer?.role !== 'ADMIN') return null", ADMIN_ROLE],

    // components/filters/useEmployeeOptions.ts
    ["components/filters/useEmployeeOptions.ts", "...peopleInOrder(people.filter(p => p.role !== 'ADMIN' && p.role !== 'SUPER_ADMIN'), locale).map(p => ({ value: p.id, label: personName(p, locale) })),", THE_PERSON],

    // components/DashboardHeader.tsx
    ["components/DashboardHeader.tsx", "case 'EMPLOYEE': return 'role_employee'", LABEL],
    ["components/DashboardHeader.tsx", "case 'TEAM_LEADER': return 'role_team_leader'", LABEL],
    ["components/DashboardHeader.tsx", "case 'ADMIN': return 'role_admin'", LABEL],
    ["components/DashboardHeader.tsx", "const showHistory = features.has('PAYROLL') && !['ADMIN', 'SUPER_ADMIN'].includes(currentUser.role)", ADMIN_ROLE],

    // components/EmployeeProfileForm.tsx
    ["components/EmployeeProfileForm.tsx", "if (userId === sessionUserId && (employee.role === 'EMPLOYEE' || employee.role === 'TEAM_LEADER')) {", THE_PERSON],
    // A Team Leader may have a team to hand over as their contract ends: its leaders asked for as it opens (PR 195)
    ["components/EmployeeProfileForm.tsx", "leadsATeam={role === 'TEAM_LEADER'}", THE_PERSON],
    // The Super Admin's roles card: the built-in Employee is the default when none is set, and an Admin-based role is never one
    ["components/CompanyRolesCard.tsx", "body: JSON.stringify({ companyId, roleId: role.builtIn === 'EMPLOYEE' ? null : role.id }),", THE_ROLE],
    ["components/CompanyRolesCard.tsx", "...(!role.isDefault && role.baseRole !== 'ADMIN' ? [", THE_ROLE],

    // lib/profile-access.ts: what a person's profile shows, for the view and the form (PR 192)
    // Only the Super Admin acts on an Admin (§4.2, rule 7)
    ["lib/profile-access.ts", "const actsOnThem = person.role !== 'ADMIN' || superAdmin", ADMIN_ROLE],
    // The same rule for editing a profile, which a client's page also asks before linking to its accountant's (PR 343)
    ["lib/profile-access.ts", "return own || (can('employees.edit') && (person.role !== 'ADMIN' || viewer?.role === 'SUPER_ADMIN'))", ADMIN_ROLE],
    // An Admin is paid outside payroll, and a role not loaded yet shows nothing
    ["lib/profile-access.ts", "const paid = !['ADMIN', 'SUPER_ADMIN'].includes(person.role) && person.role !== ''", THE_PERSON],
    // Only an employee has a team leader
    ["lib/profile-access.ts", "ownTeamLeader: own && person.role === 'EMPLOYEE',", THE_PERSON],
    ["lib/profile-access.ts", "teamLeader: can('employees.assign_team') && !own && person.role === 'EMPLOYEE',", THE_PERSON],
    // What reaches clients from the Tax Authority: its owner's to choose, or the Admins' while there's none (TAX_SERVER_PLAN.md §5)
    ["lib/tax-notice-settings.ts", 'if (actor.role !== "ADMIN" || !actor.id) return false', ADMIN_ROLE],
    ["lib/company-settings-access.ts", 'const admin = actor.role === "ADMIN" && actor.companyId === company.id', ADMIN_ROLE],
    // One's own name is asked for, not changed, on an employee's or a team leader's footing (PR 193)
    ["lib/profile-access.ts", "return own && (role === 'EMPLOYEE' || role === 'TEAM_LEADER')", THE_PERSON],
]

const ROLE_CHECK = /(===?|!==?)\s*['"](ADMIN|TEAM_LEADER|EMPLOYEE)['"]|['"](ADMIN|TEAM_LEADER|EMPLOYEE)['"]\s*(===?|!==?)|\[[^\]]*['"](ADMIN|TEAM_LEADER|EMPLOYEE)['"][^\]]*\]\s*\.includes|case\s+['"](ADMIN|TEAM_LEADER|EMPLOYEE)['"]/

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".next") continue
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full, out)
        else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$|harness/.test(entry)) out.push(full)
    }
    return out
}

/** Where the built-in roles are defined — the one place that names them by design. */
const EXEMPT_DIR = "lib/permissions/"

function roleChecks(): [file: string, line: string][] {
    const found: [string, string][] = []
    for (const file of ["app", "lib", "components", "context"].flatMap(dir => walk(dir))) {
        if (file.startsWith(EXEMPT_DIR)) continue
        for (const line of stripComments(readFileSync(file, "utf8")).split("\n")) {
            if (ROLE_CHECK.test(line)) found.push([file, line.trim()])
        }
    }
    return found
}

describe("access is decided by permission, not by role name", () => {
    const found = roleChecks()
    const key = ([file, line]: [string, string]) => `${file}: ${line}`
    const allowed = ALLOWED.map(([file, line]) => key([file, line]))

    // Counted, not just matched: a listed line copied somewhere else in the same
    // file is a new check, and must be looked at like one.
    const tally = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())
    const foundCount = tally(found.map(key))
    const allowedCount = tally(allowed)

    it("has no role check that is not listed with its reason", () => {
        const unlisted = [...foundCount].filter(([k, n]) => n > (allowedCount.get(k) ?? 0)).map(([k]) => k)
        expect(unlisted, "Ask can() / useCan() / grantFor() instead — or, if this is about the person acted on, a label, or the locked Admin role, add it to ALLOWED with the reason").toEqual([])
    })

    it("lists nothing that is no longer there", () => {
        const stale = [...allowedCount].filter(([k, n]) => n > (foundCount.get(k) ?? 0)).map(([k]) => k)
        expect(stale, "remove these from ALLOWED").toEqual([])
    })

    it("gives every listed check a reason", () => {
        for (const [, , why] of ALLOWED) expect([LABEL, THE_PERSON, ADMIN_ROLE, THE_ROLE]).toContain(why)
    })
})
