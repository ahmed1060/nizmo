import { encodeGrants, type Grants } from "./grants"

export type { Grants }

/**
 * The grants the three built-in roles are created with.
 *
 * Part A's bridge (ROLES_PLAN.md §7): until roles were data, can() answered
 * from this table, and every access check moved onto it one module at a time,
 * each proved by characterization tests that drive the real routes as every
 * role. Now each company's Admin, Team Leader and Employee roles are rows, and
 * this is what they are seeded from — by the migration that created them, and
 * by CompanyService for every company created since. can() reads the person's
 * own grants, never this table.
 *
 * The records it was proved against:
 * - Payroll — lib/permissions/payroll-access.characterization.test.ts
 * - Day off — lib/permissions/dayoff-access.characterization.test.ts
 * - Salaries and adjustments — lib/permissions/salary-access.characterization.test.ts
 * - Employees — lib/permissions/employee-access.characterization.test.ts and
 *   lib/user-lookup-scope.test.ts
 * - Tasks — lib/permissions/task-access.characterization.test.ts
 * - Obligations — lib/permissions/obligation-access.characterization.test.ts
 * - Requests, name-change requests and performance points —
 *   lib/permissions/request-access.characterization.test.ts
 * - Records, clients and cost history —
 *   lib/permissions/client-access.characterization.test.ts
 * - Screens — lib/permissions/screen-gates.test.ts
 * - Protected fields — lib/permissions/field-access.characterization.test.ts
 *
 * SUPER_ADMIN is not here. The Super Admin is outside the role system and holds
 * every permission everywhere (can() answers that before reading any grants).
 */

export type BuiltInRole = "ADMIN" | "TEAM_LEADER" | "EMPLOYEE"


export const BUILT_IN_GRANTS: Record<BuiltInRole, Grants> = {
    ADMIN: {
        // What their Home shows (LATER_CHANGES_PLAN.md §7.74), given by its migration to the companies there before it.
        "dashboard.punch": "OWN",
        "dashboard.decisions": "COMPANY",
        "dashboard.overdue": "COMPANY",
        "dashboard.my_week": "OWN",
        "dashboard.records": "COMPANY",
        "dashboard.attendance": "COMPANY",
        "dashboard.top_performers": "COMPANY",
        "dashboard.task_status": "COMPANY",
        "dashboard.pay": "COMPANY",
        // Payroll: an Admin manages their own company's payroll month and the
        // documents it produces. PAYROLL_MANAGERS in lib/payroll-scope.ts.
        "payroll.view": "COMPANY",
        "payroll.prepare": "COMPANY",
        "payroll.approve": "COMPANY",
        "payroll.issue_payslips": "COMPANY",
        "payroll.mark_paid": "COMPANY",
        // LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452: its migration gives the companies there before it.
        "salary_advances.approve": "COMPANY",
        // LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454, the same way.
        "salary_advances.manage": "COMPANY",
        // Final settlements: seeing them, and sending them (split, PR 383).
        "settlements.view": "COMPANY",
        "settlements.resend": "COMPANY",
        "debts.view": "COMPANY",
        "debts.waive": "COMPANY",
        // Implied by payroll.view. An Admin already sees every salary in their
        // company — the canViewSalary rule in app/api/users/route.ts.
        "salary.view": "COMPANY",

        // Adjustments: an Admin records, reverses and rolls back bonuses and
        // deductions for their company's people (split, PR 382).
        "salary_adjustments.add": "COMPANY",
        "salary_adjustments.reverse": "COMPANY",

        // Day off: an Admin sees their company's requests and decides them,
        // and sets people's balances and yearly allowances.
        "dayoff.view": "COMPANY",
        "dayoff.approve": "COMPANY",
        "dayoff.adjust_credit": "COMPANY",

        // Employees: an Admin manages their company's people. Making someone
        // an Admin, moving them between companies, the account status route
        // and permanent deletion stay the Super Admin's.
        "employees.view": "COMPANY",
        "employees.view_appraisal": "COMPANY",
        "employees.create": "COMPANY",
        "employees.edit": "COMPANY",
        "employees.change_status": "COMPANY",
        "employees.end_contract": "COMPANY",
        "employees.delete": "COMPANY",
        "employees.reset_password": "COMPANY",
        "employees.assign_team": "COMPANY",
        "employees.assign_role": "COMPANY",
        // When someone's contract started, which their pay follows
        // (LATER_CHANGES_PLAN.md §7.2, PR 425). Given to the companies there
        // already are by its own migration.
        "employees.edit_contract_start": "COMPANY",
        "employees.set_owner": "COMPANY",
        "salary.edit": "COMPANY",

        // Tasks: an Admin creates, edits, transfers, reviews, deletes, pays
        // and penalises their company's tasks. Reverting a reviewed task stays
        // the Super Admin's.
        "tasks.view": "COMPANY",
        "tasks.create": "COMPANY",
        "tasks.edit": "COMPANY",
        "tasks.extend": "COMPANY",
        "tasks.transfer": "COMPANY",
        "tasks.review": "COMPANY",
        "tasks.delete": "COMPANY",
        "tasks.pay": "COMPANY",
        "tasks.penalize": "COMPANY",
        // And rates their company's done tasks (LATER_CHANGES_PLAN.md §7.6).
        "tasks.rate": "COMPANY",

        // Obligations: an Admin adds, reassigns and moves along, decides and
        // deletes their company's, split from obligations.manage since PR 367.
        // Reverting a decided one stays the Super Admin's. Moving one along is
        // a permission of its own since §7.33, 33c-1.
        "obligations.view": "COMPANY",
        "obligations.create": "COMPANY",
        "obligations.edit": "COMPANY",
        "obligations.edit_details": "COMPANY",
        "obligations.move": "COMPANY",
        "obligations.extend": "COMPANY",
        "obligations.approve": "COMPANY",
        "obligations.delete": "COMPANY",
        "obligations.rate": "COMPANY",

        // Requests: an Admin sees and decides their company's, and decides
        // name changes. Deleting a completed request stays the Super Admin's.
        "requests.view": "COMPANY",
        "requests.review": "COMPANY",
        "profile_requests.review": "COMPANY",

        // Clients and their records: everything, in their company. A
        // person's cost history: anyone's in their company.
        "records.view": "COMPANY",
        "records.contribute": "COMPANY",
        "records.edit": "COMPANY",
        "records.share": "COMPANY",
        "records.delete": "COMPANY",
        "clients.view": "COMPANY",
        // Every client, not only those they're on (CLIENTS_PLAN.md §9.2): the
        // built-in Admin's alone, until a role is given it.
        "clients.view_all": "COMPANY",
        // A client's tax position, on its page (CLIENT_PORTAL_PLAN.md §9):
        // a new company's since PR 311, and given to the companies there
        // already by PR 312's migration, once PR 311's role editor, which
        // knows it, was live.
        "tax.view": "COMPANY",
        // Uploading the portal's file (CLIENT_PORTAL_PLAN.md §9): a new
        // company's since PR 315, and given to the companies there already
        // by PR 317's migration, once PR 315's role editor, which knows
        // it, was live.
        "tax.manage": "COMPANY",
        // Setting the office's tax server up (TAX_SERVER_PLAN.md), where the
        // Super Admin lets the company: the built-in Admin's alone.
        "tax.manage_server": "COMPANY",
        // A client's people who sign in to the client portal
        // (CLIENT_PORTAL_PLAN.md §9): a new company's since PR 322, and
        // given to the companies there already by PR 330's migration, once
        // PR 322's role editor, which knows it, was live. Split from
        // client_accounts.manage since PR 381, read as these three until the
        // grant for them.
        "client_accounts.view": "COMPANY",
        "client_portal.preview": "COMPANY",
        "client_accounts.invite": "COMPANY",
        "client_statements.approve": "COMPANY",
        "client_statements.delete": "COMPANY",
        "client_accounts.remove": "COMPANY",
        // The company's own copy of the client messages on WhatsApp
        // (CLIENT_PORTAL_PLAN.md §7.1, §9): a new company's since PR 348. No
        // migration gives it to the companies there before it (step 10d,
        // skipped on 2026-11-20): none was.
        "client_messages.manage": "COMPANY",
        // Adding, editing and deleting clients, split from clients.manage
        // (LATER_CHANGES_PLAN.md §2): a new company's since PR 365. The
        // companies there already hold clients.manage, read as these three
        // until the grant for them rewrites their roles.
        "clients.create": "COMPANY",
        "clients.edit": "COMPANY",
        "clients.pick_accountant": "COMPANY",
        "clients.delete": "COMPANY",
        "costs.view": "COMPANY",
        // The places tasks happen at: whoever creates tasks sees and adds
        // them; an Admin edits, archives and restores them (CLIENTS_PLAN.md
        // §2.9), split from locations.manage since PR 377. Given to the
        // companies there already were by migration 20261110000000, as
        // locations.add and locations.manage, read as locations.create (PR
        // 378) and these two until the grant for them.
        "locations.view": "COMPANY",
        "locations.create": "COMPANY",
        "locations.edit": "COMPANY",
        "locations.archive": "COMPANY",
        // Deleting one no task has used, a permission of its own since PR 450
        // (LATER_CHANGES_PLAN.md §7.21). Its migration gives it to every role
        // that holds locations.archive.
        "locations.delete": "COMPANY",
        // The saved lists of cost names and task titles: everyone adds a
        // name; an Admin renames, merges and archives them (CLIENTS_PLAN.md
        // §5.7), split from lists.manage since PR 379. Given to the companies
        // there already are by step 5's second PR, as lists.manage, read as
        // these three until the grant for them.
        "lists.add": "COMPANY",
        "lists.rename": "COMPANY",
        "lists.merge": "COMPANY",
        "lists.archive": "COMPANY",
        // What a task's client owes for its costs: an Admin sees it, sets the
        // service fees, leaves a cost off the bill and marks charges
        // collected (CLIENTS_PLAN.md §6.6). Given to the companies there
        // already are by step 6's third PR, once this release's role editor
        // is live.
        // charges.manage, read as charges.set since PR 380.
        "charges.view": "COMPANY",
        "charges.set": "COMPANY",
        "charges.collect": "COMPANY",
        // Cash advances: an Admin sees everyone's, gives them and settles
        // them (CLIENTS_PLAN.md §7.7). Given to the companies there already
        // are by step 7's third PR, once this release's role editor is live.
        "cash_advances.view": "COMPANY",
        "cash_advances.give": "COMPANY",
        "cash_advances.hold": "OWN",
        "cash_accounts.use": "COMPANY",
        "cash_accounts.manage": "COMPANY",
        // Expenses, a cost with no task (LATER_CHANGES_PLAN.md §7.25): an
        // Admin adds their own, and approves and pays back their company's.
        "expenses.add_own": "OWN",
        "expenses.approve": "COMPANY",
        "expenses.pay": "COMPANY",
        // Bill a client for a company expense, and approve it (§7.46).
        "client_expenses.record": "COMPANY",
        "client_expenses.approve": "COMPANY",
        // Approve a recurring fee's schedule once (§7.61).
        "client_fees.approve": "COMPANY",
        // Ask for a task, and approve what's asked (§7.50).
        "task_requests.create": "OWN",
        "task_requests.approve": "COMPANY",

        // Settings: the company's own settings, but only the tabs the Super
        // Admin chooses to show it, and none until they switch that on
        // (ATTENDANCE_PLAN.md §5.2). Added by migration 20261006000000.
        "settings.view": "COMPANY",
        "settings.edit": "COMPANY",

        // Attendance: an Admin sees and corrects their company's attendance,
        // never their own (ATTENDANCE_PLAN.md §14). Opens nothing for a
        // company without the attendance add-on. Added by migration
        // 20261010000000.
        "attendance.view_team": "COMPANY",
        "attendance.correct": "COMPANY",
        // Deciding overtime and permission hours: added by migration 20261012000000.
        "attendance.approve_overtime": "COMPANY",
        "attendance.approve_permissions": "COMPANY",
        // Approving check-in phones: added by migration 20261021000000.
        "attendance.approve_devices": "COMPANY",
        // Deciding face enrolments: added by migration 20261026000000.
        "attendance.approve_face": "COMPANY",
        // Setting fingerprint terminals up, where the Super Admin lets the
        // company set its own up (ATTENDANCE_PLAN.md §17.10). Given to the
        // companies there already are by PR 278's migration, once PR 277's
        // role editor, which knows it, was live.
        "attendance.manage_terminals": "COMPANY",
        // Deciding missions (ATTENDANCE_PLAN.md §6.10, PR 283). Given to the
        // companies there already are by PR 284's migration, once PR 283's
        // role editor, which knows it, was live.
        "attendance.approve_missions": "COMPANY",
    },
    // A Team Leader sees their team in the employee list and can look each of
    // them up — TEAM scope, enforced by buildUserWhereClause and
    // verifyResourceAccess. Nothing else: they do not edit people, see
    // salaries, or see or decide their team's leave today.
    //
    // A person's own profile, payslips and histories reach them through
    // owner rules on those routes, which are not permissions. Asking for
    // leave is one since UI_PLAN.md §2.3, part 2a: a company decides who may.
    TEAM_LEADER: {
        // What their Home shows (LATER_CHANGES_PLAN.md §7.74), given by its migration to the companies there before it.
        "dashboard.punch": "OWN",
        "dashboard.decisions": "TEAM",
        "dashboard.overdue": "TEAM",
        "dashboard.my_week": "OWN",
        "dashboard.records": "COMPANY",
        "dashboard.top_performers": "TEAM",
        "dashboard.task_status": "TEAM",
        "dashboard.leave": "OWN",
        "dashboard.ratings": "OWN",
        "dashboard.pay": "OWN",
        "employees.view": "TEAM",
        "employees.view_appraisal": "TEAM",

        // The same task rights as an Admin, for their team's tasks — the team
        // rule itself is verifyResourceAccess('TASK') and checkAssignees.
        // (Bulk "mark paid" filtered by company only; Part B holds it to the
        // team too — lib/permissions/bulk-pay-scope.test.ts.)
        "tasks.view": "TEAM",
        "tasks.create": "TEAM",
        "tasks.edit": "TEAM",
        "tasks.extend": "TEAM",
        "tasks.transfer": "TEAM",
        "tasks.review": "TEAM",
        "tasks.delete": "TEAM",
        "tasks.pay": "TEAM",
        "tasks.penalize": "TEAM",
        // And rates their team's done tasks (LATER_CHANGES_PLAN.md §7.6).
        "tasks.rate": "TEAM",

        // Obligations, for their team, each part of obligations.manage (PR 367).
        // Company-wide-only acts — removing other people's attachments —
        // follow from TEAM scope.
        "obligations.view": "TEAM",
        "obligations.create": "TEAM",
        "obligations.edit": "TEAM",
        "obligations.edit_details": "TEAM",
        "obligations.move": "TEAM",
        "obligations.extend": "TEAM",
        "obligations.approve": "TEAM",
        "obligations.delete": "TEAM",
        "obligations.rate": "TEAM",

        // Requests raised by their team.
        "requests.view": "TEAM",
        "requests.review": "TEAM",

        // Records are company-wide: a leader adds to them and renames
        // sections, but does not delete. Clients they read, to pick one for a
        // task. They see their own cost history as anyone does, not their
        // team's.
        "records.view": "COMPANY",
        "records.contribute": "COMPANY",
        "records.edit": "COMPANY",
        "records.share": "COMPANY",
        "clients.view": "COMPANY",
        // They create tasks, so they see and add the places tasks happen at
        // (CLIENTS_PLAN.md §2.9). Migration 20261110000000, as locations.add,
        // read as locations.create since PR 378.
        "locations.view": "COMPANY",
        "locations.create": "COMPANY",
        // Everyone adds names to the saved lists (CLIENTS_PLAN.md §5.7).
        "lists.add": "COMPANY",
        // What their team's tasks' clients owe for their costs, to see
        // (CLIENTS_PLAN.md §6.6).
        "charges.view": "TEAM",
        // Their team's cash advances, and their own, to see (§7.7).
        "cash_advances.view": "TEAM",
        // Their own expenses, and their team's to approve, as they pay their
        // team's task costs (LATER_CHANGES_PLAN.md §7.25).
        "expenses.add_own": "OWN",
        "expenses.approve": "TEAM",
        // Bill a client for a company expense, as they could with Add own
        // expenses and every client to see (§7.46).
        "client_expenses.record": "COMPANY",
        // They ask for leave of their own, as they did before it was a
        // permission (UI_PLAN.md §2.3, part 2a).
        "dayoff.request": "OWN",
        // Ask for a task, as anyone could send a General request (§7.50).
        "task_requests.create": "OWN",
        "cash_advances.hold": "OWN",
    },
    // Everyone reads and adds to the company's records, and adds names to
    // the saved lists (CLIENTS_PLAN.md §5.7).
    EMPLOYEE: {
        // What their Home shows (LATER_CHANGES_PLAN.md §7.74), given by its migration to the companies there before it.
        "dashboard.punch": "OWN",
        "dashboard.overdue": "OWN",
        "dashboard.my_week": "OWN",
        "dashboard.top_performers": "COMPANY",
        "dashboard.task_status": "OWN",
        "dashboard.leave": "OWN",
        "dashboard.ratings": "OWN",
        "dashboard.pay": "OWN",
        "records.view": "COMPANY",
        "records.contribute": "COMPANY",
        "lists.add": "COMPANY",
        // And asks for leave of their own (UI_PLAN.md §2.3, part 2a).
        "dayoff.request": "OWN",
        // And adds their own expenses, to be paid back (LATER_CHANGES_PLAN.md §7.25).
        "expenses.add_own": "OWN",
        // Ask for a task, as anyone could send a General request (§7.50).
        "task_requests.create": "OWN",
        "cash_advances.hold": "OWN",
    },
}

/**
 * A built-in role's grants as a session token carries them — what somebody on
 * that role holds until the Super Admin gives their company anything else.
 */
export function builtInGrantsToken(role: BuiltInRole): string {
    return encodeGrants(BUILT_IN_GRANTS[role])
}

export function isBuiltInRole(role: string | null | undefined): role is BuiltInRole {
    return role === "ADMIN" || role === "TEAM_LEADER" || role === "EMPLOYEE"
}
