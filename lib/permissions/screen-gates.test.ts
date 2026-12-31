import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "@/lib/strip-comments"
import { permissionsOf, type Can } from "@/lib/useCan"
import { withGrants } from "./test-actors"
import { historyParts } from "@/lib/history-parts"

/**
 * Every role check a screen made, and the permission question that replaced it.
 *
 * Screens cannot be driven the way the routes are, so the record is kept in two
 * halves. `before` is the old condition, copied from the code as it stood — the
 * role names are the record. `now` is the expression the screen asks today, and
 * `uses` is that expression as it appears in the file, so the pair cannot drift
 * apart: rewrite the screen and the snippet stops matching; change a grant in
 * lib/permissions/built-in.ts and `now` stops agreeing with `before`.
 *
 * Each pair is checked for every kind of viewer, and — where the old condition
 * also asked something about the record, such as "is this person on the task"
 * — for both answers to that.
 *
 * Left out on purpose: Super Admin tools (companies, packages, system settings,
 * audit logs, the company switcher), which stay outside the permission system,
 * and checks on another person's role ("is this row an Admin"), which ask what
 * somebody is, not what the viewer may do.
 */

type Role = "SUPER_ADMIN" | "ADMIN" | "TEAM_LEADER" | "EMPLOYEE"
const ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "TEAM_LEADER", "EMPLOYEE"]
const ACTOR: Record<Role, { role: Role; id: string; companyId: string | null; grants?: string }> = {
    SUPER_ADMIN: { role: "SUPER_ADMIN", id: "sa", companyId: null },
    ADMIN: withGrants({ role: "ADMIN", id: "admin", companyId: "c1" }),
    TEAM_LEADER: withGrants({ role: "TEAM_LEADER", id: "tl", companyId: "c1" }),
    EMPLOYEE: withGrants({ role: "EMPLOYEE", id: "emp", companyId: "c1" }),
}

type Gate = {
    what: string
    file: string | string[]
    uses: string
    before: (role: Role, flag: boolean) => boolean
    now: (p: Can, flag: boolean, role: Role) => boolean
}

const managers = (r: Role) => ["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(r)
const admins = (r: Role) => ["ADMIN", "SUPER_ADMIN"].includes(r)

const D = "app/(dashboard)/dashboard/"
const TASK = D + "tasks/[id]/client.tsx"
const OBL = D + "obligations/[id]/client.tsx"
// What a person's profile shows and changes, for its view and its form (PRs 192 and 193).
const ACCESS = "lib/profile-access.ts"
const PEOPLE = D + "employees/page.tsx"
// What an employee's history asks for and shows (PR 370).
const HISTORY = "lib/history-parts.ts"
/** Whether the Employees list offers History: any of its tabs on someone else's. */
const seesHistory = (p: Can) => historyParts({ own: false, can: x => p.can(x), has: () => true }).tabs.length > 0

const GATES: Gate[] = [
    // --- Clients, records, costs ---------------------------------------------
    // clients.manage split by what it does (PR 365): each built-in role holds all three or none.
    { what: "clients: add", file: D + "clients/page.tsx", uses: "const mayAdd = can('clients.create')", before: admins, now: p => p.can("clients.create") },
    { what: "clients: edit", file: D + "clients/page.tsx", uses: "const mayEdit = can('clients.edit')", before: admins, now: p => p.can("clients.edit") },
    { what: "clients: delete, archive, restore", file: D + "clients/page.tsx", uses: "const mayDelete = can('clients.delete')", before: admins, now: p => p.can("clients.delete") },
    { what: "new task: pick a client", file: "components/tasks/TaskCreationForm.tsx", uses: "useCan().can('clients.view')", before: managers, now: p => p.can("clients.view") },
    // The old Clients section's notes are a client's records now (CLIENTS_PLAN.md §0.2), with the same people allowed.
    { what: "records: add and edit", file: "components/records/RecordsList.tsx", uses: "const canEdit = can('records.contribute')", before: () => true, now: p => p.can("records.contribute") },
    { what: "records: delete", file: "components/records/RecordsList.tsx", uses: "const canDelete = can('records.delete')", before: admins, now: p => p.can("records.delete") },
    { what: "record sections: add", file: "components/records/SectionsCard.tsx", uses: "const canAdd = can('records.contribute')", before: () => true, now: p => p.can("records.contribute") },
    { what: "record sections: rename", file: "components/records/SectionsCard.tsx", uses: "const canRename = can('records.edit')", before: managers, now: p => p.can("records.edit") },
    { what: "record sections: delete", file: "components/records/SectionsCard.tsx", uses: "const canDelete = can('records.delete')", before: admins, now: p => p.can("records.delete") },
    // Open to whoever sees its charges too, as Mark collected is on it (CLIENTS_PLAN.md §6.4).
    { what: "a client's page: open", file: D + "clients/[id]/page.tsx", uses: "if (!seesClient && !seesRecords && !seesCharges) return <AccessDenied />", before: () => true, now: p => p.can("clients.view") || p.can("records.view") || p.can("charges.view") },
    { what: "a client's page: add a record", file: D + "clients/[id]/page.tsx", uses: "can('records.contribute') && <Button", before: () => true, now: p => p.can("records.contribute") },
    // Its tabs: Employee costs for paying them, Charged to clients for seeing charges (CLIENTS_PLAN.md §6.4).
    // And Cash advances, for seeing them, in a company that uses them (§7.5).
    { what: "costs page: open", file: "lib/costs-page-tabs.ts", uses: "if (!others.length) return mine ? \"mine-only\" : null", before: managers, now: p => p.can("tasks.pay") || p.can("charges.view") || p.can("cash_advances.view") || p.can("expenses.approve") || p.can("expenses.pay") },
    { what: "costs: pay everything", file: D + "costs/CostsClient.tsx", uses: "companyWide('tasks.pay') && canPayBatch", before: admins, now: p => p.companyWide("tasks.pay") },

    // --- Requests and name changes ---------------------------------------------
    // The one Requests page (UI_PLAN.md §2.3) asks these on the server, in its feed, for each row.
    { what: "requests: To review, others' requests", file: "lib/requests/feed.ts", uses: 'const reach = reviewReach(v, q, "requests.view", "requests.review")', before: managers, now: p => p.can("requests.view") },
    { what: "requests: decide one", file: "lib/requests/feed.ts", uses: 'can(v, "requests.view", target) && can(v, "requests.review", target)', before: managers, now: p => p.can("requests.view") && p.can("requests.review") },
    // On the one Requests page since UI_PLAN.md §2.3, part 5a: To review has others' name changes for whoever decides them.
    { what: "name changes: page", file: "lib/requests/feed.ts", uses: 'const reach = grantFor(v, "profile_requests.review")', before: r => r === "ADMIN" || r === "SUPER_ADMIN", now: p => p.can("profile_requests.review") },
    // The top bar's counter for them went in PR 204: they're counted, with all
    // that waits, on Requests in the side bar, by the page's own rule above.

    // --- Sidebar and dashboard --------------------------------------------------
    { what: "sidebar: costs", file: "lib/side-bar.ts", uses: "costs: 'tasks.pay'", before: managers, now: p => p.can("tasks.pay") },
    { what: "sidebar: employees", file: "lib/side-bar.ts", uses: "employees: 'employees.view'", before: managers, now: p => p.can("employees.view") },
    { what: "sidebar: clients", file: "lib/side-bar.ts", uses: "clients: 'clients.view'", before: managers, now: p => p.can("clients.view") },
    { what: "sidebar: payroll", file: "lib/side-bar.ts", uses: "case 'payroll': return v.can('payroll.view')", before: admins, now: p => p.can("payroll.view") },
    // How far each section counts is picked for the role (LATER_CHANGES_PLAN.md §7.74), and no further than what it sees.
    { what: "dashboard: others' tasks by status", file: D + "page.tsx", uses: "const ownStatus = shows.status === 'OWN' || !can(statusViewer, 'tasks.view')", before: managers, now: p => p.can("dashboard.task_status") && p.scope("dashboard.task_status") !== "OWN" && p.can("tasks.view") },
    { what: "dashboard: a team's tasks by status", file: D + "page.tsx", uses: "const teamStatus = !ownStatus && scopesToTeam(statusViewer, 'tasks.view')", before: r => r === "TEAM_LEADER", now: p => p.scope("dashboard.task_status") === "TEAM" && p.can("tasks.view") },
    { what: "dashboard: add employee", file: D + "page.tsx", uses: "const mayAdd = can(viewer, 'employees.create')", before: r => managers(r) && r !== "TEAM_LEADER", now: p => p.can("employees.create") },
    // A built-in Team Leader, who holds no Salary view, no longer sees their team's: they're pay (the owner, 29 Nov).
    { what: "dashboard: others' bonuses and deductions ", file: D + "page.tsx", uses: "const teamPay = pay && !!shows.pay && shows.pay !== 'OWN' && can(payViewer, 'salary.view')", before: r => managers(r) && r !== "TEAM_LEADER", now: p => p.scope("dashboard.pay") !== "OWN" && p.can("salary.view") },
    { what: "dashboard: create new task", file: D + "page.tsx", uses: "const mayCreateTask = tasks && can(viewer, 'tasks.create')", before: managers, now: p => p.can("tasks.create") },

    // --- Day off and payroll ---------------------------------------------------
    // On the one Requests page since UI_PLAN.md §2.3, part 2d: To review has
    // others' leave for whoever sees it, and its buttons where they may decide.
    { what: "day off: the company's requests", file: "lib/requests/feed.ts", uses: 'const reach = reviewReach(v, q, "dayoff.view", "dayoff.approve")', before: admins, now: p => p.can("dayoff.view") },
    { what: "day off: decide", file: "lib/requests/feed.ts", uses: 'can(v, "dayoff.approve", target)', before: admins, now: p => p.can("dayoff.approve") },
    // Added in Part B: the buttons on one request, never one's own.
    { what: "day off: decide this one (flag: one's own)", file: "lib/requests/feed.ts", uses: 'const mayDecide = !decided && can(v, "dayoff.view", target) && can(v, "dayoff.approve", target)', before: (r, own) => admins(r) && !own, now: (p, own, role) => p.canFor("dayoff.approve", own ? ACTOR[role].id : "someone-else") },
    { what: "name changes: decide this one (flag: one's own)", file: "lib/requests/feed.ts", uses: 'mayDecide: waits && can(v, "profile_requests.review", target)', before: (r, own) => admins(r) && !own, now: (p, own, role) => p.canFor("profile_requests.review", own ? ACTOR[role].id : "someone-else") },
    { what: "payroll: save draft", file: D + "payroll/page.tsx", uses: "const canPrepare = can('payroll.prepare')", before: admins, now: p => p.can("payroll.prepare") },
    { what: "payroll: approve", file: D + "payroll/page.tsx", uses: "const canApprove = can('payroll.approve')", before: admins, now: p => p.can("payroll.approve") },
    // On the building blocks, each half of paying and sending asks its own (UI_PLAN.md §5 step 5).
    { what: "payroll: delivery", file: D + "payroll/page.tsx", uses: "{view && !isDraft && delivery && (canIssue || canMarkPaid) && (", before: admins, now: p => p.can("payroll.issue_payslips") || p.can("payroll.mark_paid") },
    { what: "payroll: send payslips", file: D + "payroll/page.tsx", uses: "const canIssue = can('payroll.issue_payslips')", before: admins, now: p => p.can("payroll.issue_payslips") },
    { what: "payroll: mark paid", file: D + "payroll/page.tsx", uses: "const canMarkPaid = can('payroll.mark_paid')", before: admins, now: p => p.can("payroll.mark_paid") },
    { what: "payroll: waive a debt", file: D + "payroll/page.tsx", uses: "const canWaive = can('debts.waive')", before: admins, now: p => p.can("debts.waive") },

    // --- Employees -------------------------------------------------------------
    // Each part of an employee's history is asked for only when its route
    // answers (PR 370, lib/history-parts.ts). Before, the person, the months,
    // the day off and the costs were asked for whoever looked, and refused.
    { what: "history: the person (flag: one's own page)", file: D + "employees/[id]/history/page.tsx", uses: "const seesPerson = own || can('employees.view')", before: (r, own) => own || r !== "EMPLOYEE", now: (p, own) => own || p.can("employees.view") },
    { what: "history: months (flag: one's own page)", file: HISTORY, uses: "months: has('PAYROLL') && (own || can('salary.view'))", before: (r, own) => own || admins(r), now: (p, own) => own || p.can("salary.view") },
    { what: "history: day off (flag: one's own page)", file: HISTORY, uses: "dayOff: has('DAY_OFF') && (own || can('dayoff.view'))", before: (r, own) => own || admins(r), now: (p, own) => own || p.can("dayoff.view") },
    { what: "history: costs (flag: one's own page)", file: HISTORY, uses: "costs: has('PAYROLL') && (own || can('costs.view'))", before: (r, own) => own || admins(r), now: (p, own) => own || p.can("costs.view") },
    { what: "history: bonuses and deductions list", file: HISTORY, uses: "adjustments: has('SALARY_ADJUSTMENTS') && can('salary.view')", before: admins, now: p => p.can("salary.view") },
    { what: "history: settlements", file: HISTORY, uses: "settlements: has('PAYROLL') && can('settlements.view')", before: admins, now: p => p.can("settlements.view") },
    { what: "history: debts", file: HISTORY, uses: "debts: has('PAYROLL') && can('debts.view')", before: admins, now: p => p.can("debts.view") },
    { what: "history: asks by the parts, for the person (Codex on PR 370)", file: D + "employees/[id]/history/page.tsx", uses: "const parts = historyParts({ own, can: forPerson({ can, scope }, person, lookedUp), has: features.has })", before: () => true, now: () => true },
    { what: "history: salary label", file: D + "employees/[id]/history/page.tsx", uses: "const canSeeSalary = can('salary.view')", before: admins, now: p => p.can("salary.view") },
    // Changed in Part B: not on one's own pay (ROLES_PLAN.md §4.2, rule 5).
    // Recorded first as admins(r), own page or not.
    { what: "history: adjustments (flag: one's own page)", file: D + "employees/[id]/history/page.tsx", uses: "const canUndo = canFor('salary_adjustments.reverse', params.id as string | undefined)", before: (r, own) => admins(r) && !own, now: (p, own, role) => p.canFor("salary_adjustments.reverse", own ? ACTOR[role].id : "someone-else") },
    { what: "history: carry leave credit over (flag: one's own page)", file: D + "employees/[id]/history/page.tsx", uses: "const canCarry = canFor('dayoff.adjust_credit', id)", before: (r, own) => admins(r) && !own, now: (p, own, role) => p.canFor("dayoff.adjust_credit", own ? ACTOR[role].id : "someone-else") },
    { what: "employees: leave credit by year", file: D + "employees/page.tsx", uses: "const seesLeave = features.has('DAY_OFF') && can('dayoff.view')", before: admins, now: p => p.can("dayoff.view") },
    { what: "history: re-evaluate day off", file: D + "employees/[id]/history/page.tsx", uses: "const canReevaluateDayOff = can('dayoff.approve')", before: admins, now: p => p.can("dayoff.approve") },
    { what: "new employee: team leader", file: D + "employees/new/page.tsx", uses: "const canAssignTeam = can('employees.assign_team')", before: r => r === "SUPER_ADMIN" || r === "ADMIN", now: p => p.can("employees.assign_team") },
    { what: "new employee: role", file: D + "employees/new/page.tsx", uses: "const canAssignRole = can('employees.assign_role')", before: r => r === "SUPER_ADMIN" || r === "ADMIN", now: p => p.can("employees.assign_role") },
    { what: "employees: team-only list", file: PEOPLE, uses: "can('employees.view') && !companyWide('employees.view')", before: r => r === "TEAM_LEADER", now: p => p.can("employees.view") && !p.companyWide("employees.view") },
    { what: "employees: page", file: PEOPLE, uses: "if (viewer && !can('employees.view'))", before: r => r !== "EMPLOYEE", now: p => p.can("employees.view") },
    { what: "employees: assign teams", file: PEOPLE, uses: "const canAssignTeams = can('employees.assign_team')", before: admins, now: p => p.can("employees.assign_team") },
    { what: "employees: add", file: PEOPLE, uses: "can('employees.create') && <ButtonLink href=\"/dashboard/employees/new\"", before: admins, now: p => p.can("employees.create") },
    { what: "employees: actions row", file: PEOPLE, uses: "...(canActOnPeople ? [{ key: 'actions'", before: admins, now: p => seesHistory(p) || ["employees.edit", "salary_adjustments.add", "employees.delete"].some(x => p.can(x as any)) },
    { what: "employees: edit", file: PEOPLE, uses: "const canEdit = (e: Employee) => can('employees.edit') && (e.role", before: admins, now: p => p.can("employees.edit") },
    // Offered by "See salaries" alone until PR 370, though its tabs are for day off, costs, debts and settlements too.
    { what: "employees: history", file: PEOPLE, uses: "const seesHistory = features.has('PAYROLL') && historyParts({ own: false, can, has: features.has }).tabs.length > 0", before: admins, now: seesHistory },
    // Each row's, for that person: a grant held for a team reaches only its people (Codex on PR 370).
    { what: "employees: history for the row", file: PEOPLE, uses: "const historyOf = (e: Employee) => seesHistory && historyParts({ own: false, can: forPerson({ can, scope }, { userId: e.id, teamLeaderId: e.teamLeaderId ?? null, companyId: viewer?.companyId ?? null }), has: features.has }).tabs.length > 0", before: admins, now: seesHistory },
    { what: "employees: history link", file: PEOPLE, uses: "if (historyOf(e) && notAdmin) items.push({ key: 'history'", before: admins, now: seesHistory },
    { what: "employees: actions row asks the history's", file: PEOPLE, uses: "const canActOnPeople = can('employees.edit') || seesHistory", before: admins, now: seesHistory },
    { what: "employees: bonus and deduction", file: PEOPLE, uses: "if (features.has('SALARY_ADJUSTMENTS') && can('salary_adjustments.add') && notAdmin)", before: admins, now: p => p.can("salary_adjustments.add") },
    { what: "employees: delete", file: PEOPLE, uses: "if (can('employees.delete') && e.role", before: admins, now: p => p.can("employees.delete") },
    { what: "profile: sends salary", file: ACCESS, uses: "changeSalary: can('salary.edit') && !own", before: r => r === "ADMIN" || r === "SUPER_ADMIN", now: p => p.can("salary.edit") },
    { what: "profile: sends day-off credit", file: ACCESS, uses: "changeDayOffCredit: can('dayoff.adjust_credit') && !own", before: r => r === "ADMIN" || r === "SUPER_ADMIN", now: p => p.can("dayoff.adjust_credit") },
    { what: "profile: sends status", file: ACCESS, uses: "status: can('employees.change_status') && !own,", before: r => r === "ADMIN" || r === "SUPER_ADMIN", now: p => p.can("employees.change_status") },
    { what: "profile: sends team leader", file: ACCESS, uses: "teamLeader: can('employees.assign_team') && !own", before: r => r === "ADMIN" || r === "SUPER_ADMIN", now: p => p.can("employees.assign_team") },
    { what: "profile: salary shown (flag: own profile)", file: ACCESS, uses: "salary: (can('salary.view') || own) && paid && payroll,", before: (r, self) => admins(r) || self, now: (p, self) => p.can("salary.view") || self },
    { what: "profile: salary editable", file: ACCESS, uses: "changeSalary: can('salary.edit') && !own", before: admins, now: p => p.can("salary.edit") },
    { what: "profile: day-off credit shown (flag: own profile)", file: ACCESS, uses: "dayOffCredit: (can('dayoff.view') || own) && paid && leave,", before: (r, self) => admins(r) || self, now: (p, self) => p.can("dayoff.view") || self },
    { what: "profile: day-off credit editable", file: ACCESS, uses: "changeDayOffCredit: can('dayoff.adjust_credit') && !own", before: admins, now: p => p.can("dayoff.adjust_credit") },
    { what: "profile: reset password", file: ACCESS, uses: "resetPassword: can('employees.reset_password') && !own", before: admins, now: p => p.can("employees.reset_password") },
    // Asking for a role is gone (LATER_CHANGES_PLAN.md §7.59): shown to whoever gives one.
    { what: "profile: role", file: ACCESS, uses: "role: can('employees.assign_role') && !own,", before: r => r === "SUPER_ADMIN" || r === "ADMIN", now: p => p.can("employees.assign_role") },
    // It followed the status, for whoever could change one (PR 192).
    { what: "profile: end contract", file: ACCESS, uses: "endContract: can('employees.end_contract') && !own", before: admins, now: p => p.can("employees.end_contract") },
    { what: "profile: status", file: ACCESS, uses: "status: can('employees.change_status') && !own,", before: r => r === "SUPER_ADMIN" || r === "ADMIN", now: p => p.can("employees.change_status") },

    // --- Tasks ------------------------------------------------------------------
    { what: "task list: own only", file: D + "tasks/page.tsx", uses: "if (scope === null)", before: r => r === "EMPLOYEE", now: p => p.scope("tasks.view") === null },
    { what: "task list: team views", file: D + "tasks/page.tsx", uses: "} else if (scope === 'TEAM') {", before: r => r === "TEAM_LEADER", now: p => p.scope("tasks.view") === "TEAM" },
    { what: "task list: company", file: D + "tasks/page.tsx", uses: "} else if (scope === 'COMPANY') {", before: r => r === "ADMIN", now: p => p.scope("tasks.view") === "COMPANY" },
    { what: "task page: sees others' tasks", file: D + "tasks/[id]/page.tsx", uses: "const seesOthersTasks = can(viewer, 'tasks.view')", before: r => r !== "EMPLOYEE", now: p => p.can("tasks.view") },
    { what: "tasks: tabs", file: D + "tasks/TasksClient.tsx", uses: "{reach === 'TEAM' && (", before: r => r === "TEAM_LEADER", now: p => p.scope("tasks.view") === "TEAM" },
    { what: "tasks: employee filters", file: D + "tasks/TasksClient.tsx", uses: "const ownTasksOnly = reach === null", before: r => r === "EMPLOYEE", now: p => p.scope("tasks.view") === null },
    { what: "tasks: create", file: D + "tasks/TasksClient.tsx", uses: "can('tasks.create') && <ButtonLink", before: managers, now: p => p.can("tasks.create") },
    { what: "task: overdue lock (flag: on the task)", file: TASK, uses: "const isRestrictedRole = !seesOthersTasks || (teamReach && isUserAssignee)", before: (r, on) => r === "EMPLOYEE" || (r === "TEAM_LEADER" && on), now: (p, on) => !p.can("tasks.view") || (p.scope("tasks.view") === "TEAM" && on) },
    { what: "task: acts as assignee (flag: on the task)", file: TASK, uses: "(!seesOthersTasks || isOnTask)", before: (r, on) => r === "EMPLOYEE" || on, now: (p, on) => !p.can("tasks.view") || on },
    { what: "task: transfer", file: TASK, uses: "const canTransfer = can('tasks.transfer')", before: managers, now: p => p.can("tasks.transfer") },
    ...(["tasks.edit", "tasks.delete", "tasks.review"] as const).map((perm): Gate => ({
        what: `task: ${perm} (flag: on the task)`, file: TASK, uses: `mayManage('${perm}')`,
        before: (r, on) => managers(r) && (r === "TEAM_LEADER" || !on),
        now: (p, on) => p.can(perm) && (p.scope(perm) === "TEAM" || !on),
    })),
    { what: "task: remove an attachment (flag: uploaded it)", file: TASK, uses: "(att.uploadedById === userId || can('tasks.edit'))", before: (r, mine) => mine || managers(r), now: (p, mine) => mine || p.can("tasks.edit") },
    { what: "task: remove a note (flag: wrote it)", file: TASK, uses: "(log.authorId === userId || canEditTask)", before: (r, mine) => mine || managers(r), now: (p, mine) => mine || p.can("tasks.edit") },
    { what: "task: remove a cost (flag: added it)", file: "components/TaskCostsSection.tsx", uses: "(c.authorId === userId || can('tasks.edit'))", before: (r, mine) => mine || managers(r), now: (p, mine) => mine || p.can("tasks.edit") },
    { what: "task: individual settlements", file: "components/TaskCostsSection.tsx", uses: "can('tasks.pay') && isReviewed(task.status)", before: managers, now: p => p.can("tasks.pay") },
    { what: "task: penalty", file: "components/TaskLocationHistorySection.tsx", uses: "can('tasks.penalize') && !['PENDING', 'IN_PROGRESS']", before: managers, now: p => p.can("tasks.penalize") },
    { what: "task: verify a location", file: "components/TaskLocationHistorySection.tsx", uses: "const canVerify = can('tasks.review')", before: managers, now: p => p.can("tasks.review") },
    { what: "task: delete a location (flag: on the task)", file: "components/TaskLocationHistorySection.tsx", uses: "(!can('tasks.view') || task.assignees", before: (r, on) => r === "EMPLOYEE" || on, now: (p, on) => !p.can("tasks.view") || on },
    { what: "task: delete a location entry (flag: added it)", file: "components/TaskLocationHistorySection.tsx", uses: "(loc.authorId === userId || can('tasks.edit'))", before: (r, mine) => mine || managers(r), now: (p, mine) => mine || p.can("tasks.edit") },

    // --- Obligations -------------------------------------------------------------
    // obligations.manage split by what is done to one (PR 367): each built-in role holds all four or none, at one scope.
    { what: "obligations: create", file: D + "obligations/ObligationsClient.tsx", uses: "permissions.can('obligations.create') && <ButtonLink", before: managers, now: p => p.can("obligations.create") },
    { what: "obligations: employee filters", file: D + "obligations/ObligationsClient.tsx", uses: "const ownObligationsOnly = !permissions.can('obligations.view')", before: r => r === "EMPLOYEE", now: p => !p.can("obligations.view") },
    // The team-only pickers are the server's now: the names-only list for each action (PR 371, lib/assignees.test.ts).
    { what: "obligation: overdue lock (flag: on it)", file: OBL, uses: "const isRestrictedRole = !seesOthers || (teamReach && isUserAssignee)", before: (r, on) => r === "EMPLOYEE" || (r === "TEAM_LEADER" && on), now: (p, on) => !p.can("obligations.view") || (p.scope("obligations.view") === "TEAM" && on) },
    // Was `r === "EMPLOYEE"`, then `!can('obligations.view')`: handing it in is
    // for whoever it's assigned to, whatever their role, as a task's is
    // (LATER_CHANGES_PLAN.md §7.14, PR 438).
    { what: "obligation: acts as assignee (flag: on it)", file: OBL, uses: "{isOnIt && working && !ownHandInRecorded && (", before: (_r, on) => on, now: (_p, on) => on },
    { what: "obligation: edit", file: OBL, uses: "const canEdit = can('obligations.edit')", before: managers, now: p => p.can("obligations.edit") },
    ...(["obligations.approve", "obligations.delete"] as const).map((perm): Gate => ({
        what: `obligation: ${perm} (flag: on it)`, file: OBL, uses: "const ownRule = (permission: 'obligations.approve' | 'obligations.delete') => can(permission) && (scope(permission) === 'TEAM' || !isOnIt)",
        before: (r, on) => managers(r) && (r === "TEAM_LEADER" || !on),
        now: (p, on) => p.can(perm) && (p.scope(perm) === "TEAM" || !on),
    })),
    // Moving it along since LATER_CHANGES_PLAN.md §7.33, 33c-1, which every role reassigning it is given at the same scope.
    { what: "obligation: remove an attachment (flag: uploaded it)", file: OBL, uses: "canMove && (att.uploadedById === userId || companyWide('obligations.move'))", before: (r, mine) => managers(r) && (mine || admins(r)), now: (p, mine) => p.can("obligations.move") && (mine || p.companyWide("obligations.move")) },
]

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full, out)
        else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full)
    }
    return out
}

const sources = new Map<string, string>()
const source = (path: string) => {
    if (!sources.has(path)) sources.set(path, stripComments(readFileSync(path, "utf8")))
    return sources.get(path)!
}

describe("no screen rebuilds a viewer from a role name", () => {
    // A role's name says nothing about what it holds once roles are data:
    // permissionsOf({ role }) would answer every custom role as nobody. The
    // viewer comes from useCan() — the session, or the layout's copy of it.
    it("never passes permissionsOf an actor built from a role", () => {
        const screens = ["app", "components"].flatMap(dir => walk(dir))
        const offenders = screens.filter(file => /permissionsOf\(\s*\{\s*role\b/.test(source(file)))
        expect(offenders).toEqual([])
    })
})

describe("each screen gate asks what it replaced", () => {
    for (const gate of GATES) {
        describe(gate.what, () => {
            for (const file of ([] as string[]).concat(gate.file)) {
                it(`is what ${file} asks`, () => {
                    expect(source(file)).toContain(gate.uses)
                })
            }
            for (const role of ROLES) {
                for (const flag of [false, true]) {
                    it(`answers as before for ${role}${flag ? " (flag set)" : ""}`, () => {
                        expect(gate.now(permissionsOf(ACTOR[role]), flag, role)).toBe(gate.before(role, flag))
                    })
                }
            }
        })
    }
})
