import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync } from "node:fs"
import { Client } from "pg"
import { PrismaClient } from "@prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { BUILT_IN_GRANTS, builtInGrantsToken } from "@/lib/permissions/built-in"
import { decodeGrants, encodeGrants } from "@/lib/permissions/grants"
import { RoleService } from "@/lib/services/role.service"
import { RoleAssignmentService } from "@/lib/services/role-assignment.service"
import { holdersOf } from "@/lib/permissions/holders"
import { grantsFromRows } from "@/lib/permissions/grant-rules"
import { AccessReportService } from "@/lib/services/access-report.service"
import { RoleTemplateService } from "@/lib/services/role-template.service"

/**
 * Roles as data, against a real Postgres.
 *
 * Everything else about roles is tested without a database; the migration,
 * its CHECKs and its triggers cannot be. So this builds a database from the
 * migration files — the ones before roles, then data as it stood, then the
 * roles migration — and checks what came out, what is refused, and that the
 * services write what the database accepts.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database, e.g. postgresql://postgres@localhost:5432/postgres.
 * Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = ["0_init", "20260920000000_team_leader"]
const ROLES = "20260927000000_roles"
const TEMPLATES = "20260928000000_role_templates"
const REQUESTS = "20260929000000_role_requests"
const ACTING = "20260930000000_acting_roles"
const CHANGES = "20261001000000_role_change_requests"
const STEP_UP = "20261002000000_step_up"
const REVIEWS = "20261003000000_access_reviews"
const NOTICE_KEYS = "20261004000000_notification_keys"
const REVIEW_SNAPSHOTS = "20261005000000_access_review_snapshots"
const ADMIN_SETTINGS = "20261006000000_admin_settings"
const ATTENDANCE_ADDONS = "20261007000000_attendance_addons"
const ATTENDANCE_PUNCHES = "20261010000000_attendance_punches"
const ATTENDANCE_DAYS = "20261011000000_attendance_days"
const ATTENDANCE_REQUESTS = "20261012000000_attendance_requests"
// Adds a column to Company, which the role services read and write.
const ATTENDANCE_PAYROLL = "20261014000000_attendance_payroll"
// Notification.priority, which every notice written here now carries; it
// alters the terminals' tables, so those come first.
const ATTENDANCE_TERMINALS = "20261018000000_attendance_terminals"
const TERMINAL_ALERTS = "20261019000000_attendance_terminal_alerts"
// The built-in Admin role's attendance.approve_devices (§9.3).
const CHECK_IN_PHONES = "20261021000000_attendance_check_in_phones"
// Notification.pushedAt, which every notice written here now carries (§13.4).
const PUSH = "20261023000000_attendance_push"
const PUSH_CLAIM = "20261024000000_push_claim"
// The App Attest columns, and face verification: the built-in Admin role's
// attendance.approve_face, and User.faceVerificationRequired, which the
// services here read (§9.5).
const APP_ATTEST = "20261025000000_app_attest"
const FACE = "20261026000000_face_switches"
const FACE_REVIEWS = "20261027000000_face_reviews"
// Company.brandColour and SystemSettings.brandColour (UI_PLAN.md §4.6).
const BRAND_COLOUR = "20261103000000_brand_colour"
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
// clients.* became records.* (CLIENTS_PLAN.md §0.2): the built-in roles'
// grants went through it.
const RECORDS = "20261104000000_records_on_clients"
// And on: 0a kept Records grants from editors that didn't know them, 0b
// dropped that and the renaming on the way in, and 0c rewrote vendors.* to
// clients.* (CLIENTS_PLAN.md §0.3), which this release writes.
const RECORDS_KEPT = "20261104000003_records_grants_kept"
const RECORDS_COMPAT_DROPPED = "20261106000000_records_compat_dropped"
const CLIENT_NAMES = "20261107000000_client_names_stored"
// 0d: the Vendor table becomes Client, as the code names it. Client accounts
// are kept against it (below).
const CLIENT_NAMES_IN_DATABASE = "20261108000000_client_names_in_database"
// The built-in Admin and Team Leader roles' locations.* (CLIENTS_PLAN.md §2.9).
const LOCATIONS_GRANTED = "20261110000000_locations_granted"
// Every role's lists.add, and the built-in Admin's lists.manage (CLIENTS_PLAN.md §5.10).
const LISTS_GRANTED = "20261116000000_lists_granted"
// The built-in Admin and Team Leader roles' charges.* (CLIENTS_PLAN.md §6.6, §6.8).
const CHARGES_GRANTED = "20261119000000_charges_granted"
// Company.cashAdvancesAllowed and cashAdvancesOn, the cash advance switches
// (CLIENTS_PLAN.md §7.6).
const CASH_ADVANCES = "20261120000000_cash_advances"
// The built-in Admin and Team Leader roles' cash_advances.* (CLIENTS_PLAN.md §7.7, §7.8).
const CASH_ADVANCES_GRANTED = "20261122000000_cash_advances_granted"
// The built-in Employee and Team Leader roles' dayoff.request (UI_PLAN.md §2.3, part 2b).
const DAYOFF_REQUEST_GRANTED = "20261124000000_dayoff_request_granted"
// Company.usernameCode and usernameNext, which hiring reads and writes to
// make up a username (lib/username.ts).
const USERNAME_CODES = "20261129000000_company_username_code"
// User.keptSession, which every read of a person's whole row now carries
// (lib/session-kept.ts, PR 228).
const KEPT_SESSION = "20261203000000_kept_session"
// Company.costNamesFromListOnly (CLIENTS_PLAN.md §6.9), and the high-risk
// switches, Company.confirmHighRisk and SystemSettings.confirmHighRisk
// (ROLES_PLAN.md §6.15).
const COST_NAMES_FROM_LIST = "20261205000000_cost_names_from_list"
const CONFIRM_HIGH_RISK = "20261206000000_confirm_high_risk"
// Company.terminalsSetupByCompany, the Super Admin's switch letting a company
// set its own fingerprint terminals up (ATTENDANCE_PLAN.md §17.10).
const TERMINALS_SETUP = "20261220000000_terminals_setup"
// The built-in Admin role's attendance.manage_terminals, for the companies
// there before it (ATTENDANCE_PLAN.md §17.10, PR 278).
const TERMINALS_GRANTED = "20261221000000_terminals_granted"
// The built-in Admin role's attendance.approve_missions, for the companies
// there before it (ATTENDANCE_PLAN.md §6.10, PR 284).
const MISSIONS_GRANTED = "20261225000000_missions_granted"
// Company.terminalsDirectAllowed, the Super Admin's switch for terminals
// straight to Nizmo (ATTENDANCE_PLAN.md §17.8, PR 290).
const TERMINAL_CONNECTION = "20261229000000_terminal_connection"
// Package.hasClientPortal, the client portal add-on, which a role's preview
// reads with the package's other switches (CLIENT_PORTAL_PLAN.md §2, PR 310).
const CLIENT_PORTAL_ADDON = "20270101000000_client_portal_addon"
// The built-in Admin role's tax.view, for the companies there before it
// (CLIENT_PORTAL_PLAN.md §9, §12 step 2c, PR 312).
const TAX_VIEW_GRANTED = "20270103000000_tax_view_granted"
// The built-in Admin role's tax.manage, for the companies there before it
// (CLIENT_PORTAL_PLAN.md §9, §12 step 3d, PR 317).
const TAX_MANAGE_GRANTED = "20270105000000_tax_manage_granted"
// Client accounts, where adding one of the company's people looks for their
// email (CLIENT_PORTAL_PLAN.md §5.1, PR 322).
const CLIENT_ACCOUNTS = "20270106000000_client_accounts"
// The built-in Admin role's client_accounts.manage, for the companies there
// before it (CLIENT_PORTAL_PLAN.md §9, §12 step 6d, PR 330).
const CLIENT_ACCOUNTS_GRANTED = "20270109000000_client_accounts_granted"
// Every split permission written as its parts (LATER_CHANGES_PLAN.md §2, PR 385).
const SPLIT_GRANTED = "20270118000000_split_permissions_granted"
/**
 * Grant rows as that migration writes them: each split permission as its
 * parts, from its own list, at its scope, the wider kept. What the app reads
 * a role saved before it as, the split ones being retired since (PR 386).
 */
const asParts = (rows: { permission: string; scope: string }[]) => {
    const pairs = [...sql(SPLIT_GRANTED).matchAll(/\('([a-z_.]+)', '([a-z_.]+)'\)/g)].map(m => [m[1], m[2]])
    const WIDTH: Record<string, number> = { OWN: 1, TEAM: 2, COMPANY: 3 }
    const out = new Map<string, string>()
    for (const r of rows) {
        const parts = [...new Set(pairs.filter(([old]) => old === r.permission).map(([, part]) => part))]
        for (const p of parts.length ? parts : [r.permission]) if (!out.has(p) || WIDTH[r.scope] > WIDTH[out.get(p)!]) out.set(p, r.scope)
    }
    return [...out].map(([permission, scope]) => ({ permission, scope }))
}
/**
 * And what a migration after the split gives whoever holds one of its parts:
 * Delete locations, to whoever holds Archive and restore locations (PR 450,
 * LOCATION_DELETE_GRANTED); Rate tasks and Rate obligations, to whoever holds
 * Review submitted tasks or Approve or reject obligations, at its scope
 * (LATER_CHANGES_PLAN.md §7.6, RATE_GRANTED); Move obligations along, to
 * whoever holds Reassign obligations, at its scope (§7.33, 33c-1, MOVE_GRANTED);
 * Extend obligations' deadlines, to whoever holds Move obligations along, at
 * its scope (§7.34, 34a-1).
 */
const withLaterGrants = (rows: { permission: string; scope: string }[]) => {
    const out = rows.some(r => r.permission === "locations.archive") && !rows.some(r => r.permission === "locations.delete")
        ? [...rows, { permission: "locations.delete", scope: "COMPANY" }]
        : [...rows]
    for (const [given, holding] of [["tasks.rate", "tasks.review"], ["obligations.rate", "obligations.approve"], ["obligations.move", "obligations.edit"], ["obligations.extend", "obligations.move"], ["tasks.extend", "tasks.edit"], ["obligations.edit_details", "obligations.edit"], ["clients.pick_accountant", "clients.edit"], ["client_portal.preview", "client_accounts.view"]]) {
        const held = out.find(r => r.permission === holding)
        if (held && !out.some(r => r.permission === given)) out.push({ permission: given, scope: held.scope })
    }
    // View employee appraisal, at the wider of Rate tasks and Rate obligations (§7.38).
    const rated = out.filter(r => r.permission === "tasks.rate" || r.permission === "obligations.rate").map(r => r.scope)
    if (rated.length && !out.some(r => r.permission === "employees.view_appraisal"))
        out.push({ permission: "employees.view_appraisal", scope: rated.includes("COMPANY") ? "COMPANY" : rated.includes("TEAM") ? "TEAM" : "OWN" })
    // Record and Approve client expenses, for whoever could do each before (§7.46).
    const at = (permission: string) => out.find(r => r.permission === permission)?.scope
    if ((at("charges.set") || (at("expenses.add_own") && at("clients.view") === "COMPANY")) && !at("client_expenses.record"))
        out.push({ permission: "client_expenses.record", scope: "COMPANY" })
    if (at("expenses.approve") === "COMPANY" && at("charges.view") === "COMPANY" && !at("client_expenses.approve"))
        out.push({ permission: "client_expenses.approve", scope: "COMPANY" })
    return out
}
// User.whatsappNumber, which every read of a person's whole row now carries
// (CLIENT_PORTAL_PLAN.md §7, step 9a, PR 340).
const WHATSAPP_NUMBER = "20270111000000_user_whatsapp_number"
// Company.taxUpdateEmails, the update email's switch, which every read of a
// company's whole row now carries (CLIENT_PORTAL_PLAN.md §4.4, step 11a, PR 350).
const TAX_UPDATE_EMAILS = "20270115000000_company_tax_update_emails"
// User.firstNameAr and lastNameAr, and Company.nameAr, which hiring and a new
// company write, and every read of a person's or a company's whole row now
// carries (LATER_CHANGES_PLAN.md §3, step 1, PR 398).
const NAMES_IN_ARABIC = "20270119000000_names_in_arabic"
// The built-in Admin role's employees.edit_contract_start, for the companies
// there before it (LATER_CHANGES_PLAN.md §7.2, PR 425).
const CONTRACT_START_GRANTED = "20270122000000_contract_start_permission"
const OWNERS = "20270123000000_owner_periods"
// Payday and when payroll closes (PR 430).
const PAYDAY_AND_CLOSE = "20270124000000_payday_and_close"
// The days a final settlement counted, frozen with it (Codex review on PR 430).
const SETTLED_DAYS = "20270125000000_settled_attendance_days"
// Answering access reviews, a permission of its own, given to every role and
// template with Assign roles (LATER_CHANGES_PLAN.md §7.15, PR 439).
const REVIEW_ACCESS_GRANTED = "20270127000000_access_review_permission"
// The salary advance rules, columns on the company with their defaults
// (LATER_CHANGES_PLAN.md §7.5, step 2, PR 445).
const SALARY_ADVANCE_POLICY = "20270130000000_salary_advance_policy"
// Whether each person sees what's left of their permission hours (LATER_CHANGES_PLAN.md §7.18, PR 446).
const PERMISSION_LEFT = "20270131000000_permission_left_shown"
// Deleting a location, a permission of its own, given to every role and
// template with Archive and restore locations (LATER_CHANGES_PLAN.md §7.21, PR
// 450). Not run with the others: it reads Archive and restore locations, which
// a role has only once the split (SPLIT_GRANTED) wrote it, as in production.
const LOCATION_DELETE_GRANTED = "20270202000000_location_delete_permission"
// Approving salary advances, a permission of the built-in Admin role's
// (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452). Its grant alone: the rest adds
// to the salary advances' table, which this database hasn't, as it needs Live
// updates' triggers.
const SALARY_ADVANCE_APPROVE_GRANTED = "20270203000000_salary_advance_approve"
// Managing salary advances, the same way (§7.5, step 5a, PR 454).
const SALARY_ADVANCE_MANAGE_GRANTED = "20270205000000_salary_advance_manage"
// Rating finished work: the company's setting, with its default, and the
// ratings' tables (LATER_CHANGES_PLAN.md §7.6).
const WORK_RATINGS = "20270209000000_work_ratings"
// SystemSettings.showWhatsNew, the Super Admin's switch for What's new in the
// version label's dialog (LATER_CHANGES_PLAN.md §7.27).
const WHATS_NEW_SWITCH = "20270213000001_whats_new_switch"
// Rate tasks and Rate obligations, given to every role and template holding
// Review submitted tasks, or Approve or reject obligations, at that scope (§7.6).
// Not run with the others: Approve or reject obligations is a part the split
// (SPLIT_GRANTED) wrote, as Delete locations' is.
const RATE_GRANTED = "20270209000001_rate_permissions"
// Move obligations along, given to every role and template holding Reassign
// obligations, at that scope (LATER_CHANGES_PLAN.md §7.33, 33c-1). Not run with
// the others: Reassign obligations is a part the split (SPLIT_GRANTED) wrote.
const MOVE_GRANTED = "20270217000000_obligation_move_permission"
// Expenses: their table and the company's Ask for receipts, and the three
// permissions, Add own expenses to every role, Approve and Pay expenses to
// whoever pays task costs (LATER_CHANGES_PLAN.md §7.25, step 25a). Run with
// the others: Pay task costs was never split.
const EXPENSES = "20270210000000_expenses"
// A task's check-in as attendance: its punch source, the punch's task, and the
// company's switch (LATER_CHANGES_PLAN.md §7.24, 24a).
const TASK_CHECK_INS = "20270225000000_task_check_ins"
// Employee appraisal: the company's two switches (LATER_CHANGES_PLAN.md §7.38).
const EMPLOYEE_APPRAISAL = "20270226000000_employee_appraisal"
// Optional ratings: the company's two switches and the work's completion dates (LATER_CHANGES_PLAN.md §7.36).
const OPTIONAL_RATINGS = "20270227000000_optional_ratings"
// Custody for a task or a client: the company's switch, off to start (LATER_CHANGES_PLAN.md §7.42).
const CUSTODY_FOR_PURPOSES = "20270315000002_custody_for_purposes"
// How the company pays costs and expenses back, manual with every way to start (LATER_CHANGES_PLAN.md §7.42; PR 501).
const REIMBURSEMENT_METHODS = "20270317000000_reimbursement_methods"
// Company.clientExpenseCorrections, and Record and Approve client expenses for
// whoever could do each before (LATER_CHANGES_PLAN.md §7.46).
const CLIENT_EXPENSES = "20270318000000_client_expenses"
const CLIENT_EXPENSE_PERMISSIONS = "20270318000003_client_expense_permissions"
// Create task requests for every role, Approve task requests for the built-in Admin (§7.50).
const TASK_REQUEST_PERMISSIONS = "20270321000001_task_request_permissions"
// Hold custody for every role, Use and Manage cash accounts for the built-in Admin (§7.51).
const CASH_ACCOUNT_PERMISSIONS = "20270322000000_cash_account_permissions"
// Pick a client's responsible accountant for every role holding Edit clients
// (§7.43). Not run with the others: Edit clients is a part the split
// (SPLIT_GRANTED) wrote, as Delete locations' is.
const ACCOUNTANT_PERMISSION = "20270323000000_client_accountant_permission"
// Approve client fees, for every role approving client expenses company-wide
// (§7.61). Its role part only: the tables it also changes aren't built here.
const CLIENT_FEE_PERMISSION = "20270401000000_client_fee_schedules"
// Approve and Delete statements, for the built-in Admin (CLIENT_PORTAL_ROUND_2_PLAN.md §2).
// Its role part only, as above.
const STATEMENT_PERMISSIONS = "20270405000000_client_portal_statements"
// A notification may go to a client's person too (PR 569): the column the
// notices written here are read back with.
const CLIENT_NOTIFICATIONS = "20270406000000_client_portal_notifications"
// Company.clientMfaRequired, which every read of a company's whole row now carries (PR 572).
const CLIENT_TWO_FACTOR = "20270409000000_client_portal_two_factor"
// The company an audit entry names, which every act on a role is logged with (§7.66, PR 4).
const AUDIT_LOG_BASE = "20270410000000_audit_log_base"
// Company.companyReportsOn and User.companyReportEmails, which every read of a
// company's or a person's whole row now carries (LATER_CHANGES_PLAN.md §7.73).
const COMPANY_REPORTS = "20270412000000_company_reports"
// Company.deviceNoticesOn, which every read of a company's whole row now carries (LATER_CHANGES_PLAN.md §7.76).
const DEVICE_NOTICES = "20270413000000_device_notices"
// What each role's Home shows (LATER_CHANGES_PLAN.md §7.74).
const DASHBOARD_SECTIONS = "20270414000000_dashboard_sections"
/** That migration, which makes a function for its own connection: here one connection runs it more than once. */
const dashboardSections = () => `DROP FUNCTION IF EXISTS pg_temp.home_sections(text, jsonb);\n${sql(DASHBOARD_SECTIONS)}`
// Set up the tax server, for the built-in Admin (TAX_SERVER_PLAN.md), and the company's switch beside its table.
const TAX_SERVER = "20270416000000_tax_server"
const TAX_SERVER_PERMISSION = "20270416000001_tax_server_permission"
// Where a company's claims come from, which every read of its whole row now carries (TAX_SERVER_PLAN.md).
const TAX_CLAIMS_SOURCE = "20270417000000_tax_claims_source"
// The company's choices of what reaches its clients by itself (§7.79)
const TAX_NOTICES_AUTOMATIC = "20270419000000_tax_notices_automatic"
// Who works on each client, and See all clients for the built-in Admin (CLIENTS_PLAN.md §9.2).
const CLIENT_STAFF = "20270421000000_client_staff"
// Share records with the client (PR 570), given to every role holding records.edit.
const RECORD_SHARING = "20270407000000_client_portal_documents"
// See the portal as the client does (PR 571), given to every role holding
// client_accounts.view. Not run with the others: that is a part the split
// (SPLIT_GRANTED) wrote, as Delete locations' is.
const PORTAL_PREVIEW = "20270408000000_client_portal_preview"
const fromWith = (name: string, start: string) => sql(name).slice(sql(name).indexOf(start))
const EXPENSES_GRANTED = "20270210000001_expense_permissions"
const grantOnly = (name: string) => sql(name).slice(sql(name).indexOf('INSERT INTO "RoleGrant"'))
// Given to a new company's built-in roles only: no migration gives it to the
// companies there before it, as none was when it came (CLIENT_PORTAL_PLAN.md
// §9, §12 step 10d, skipped on 2026-11-20; PR 348).
const GRANTED_LATER = ["client_messages.manage"]

const BEFORE_ROLES = `
INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c1', 'One', now()), ('c2', 'Two', now());
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId", "teamLeaderId") VALUES
 ('a1', 'a1@x', 'p', 'A', '1', 'ADMIN', 2026, 'a1', 'c1', NULL),
 ('t1', 't1@x', 'p', 'T', '1', 'TEAM_LEADER', 2026, 't1', 'c1', NULL),
 ('e1', 'e1@x', 'p', 'E', '1', 'EMPLOYEE', 2026, 'e1', 'c1', 't1'),
 ('e2', 'e2@x', 'p', 'E', '2', 'EMPLOYEE', 2026, 'e2', 'c2', NULL),
 ('sa', 'sa@x', 'p', 'S', 'A', 'SUPER_ADMIN', 2026, 'sa', NULL, NULL),
 ('lone', 'lone@x', 'p', 'L', 'O', 'ADMIN', 2026, 'lone', NULL, NULL);
`

describe.skipIf(!ADMIN_URL)("roles as data, in Postgres", () => {
    const dbName = `roles_test_${Date.now()}`
    let db: Client
    let prisma: PrismaClient

    beforeAll(async () => {
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${dbName}`)
        await admin.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) await db.query(sql(m))
        await db.query(BEFORE_ROLES)
        await db.query(sql(ROLES))
        await db.query(sql(TEMPLATES))
        await db.query(sql(REQUESTS))
        await db.query(sql(ACTING))
        await db.query(sql(CHANGES))
        await db.query(sql(STEP_UP))
        await db.query(sql(REVIEWS))
        await db.query(sql(NOTICE_KEYS))
        await db.query(sql(REVIEW_SNAPSHOTS))
        await db.query(sql(ADMIN_SETTINGS))
        await db.query(sql(ATTENDANCE_ADDONS))
        await db.query(sql(ATTENDANCE_PUNCHES))
        await db.query(sql(ATTENDANCE_DAYS))
        await db.query(sql(ATTENDANCE_REQUESTS))
        await db.query(sql(ATTENDANCE_PAYROLL))
        await db.query(sql(ATTENDANCE_TERMINALS))
        await db.query(sql(TERMINAL_ALERTS))
        await db.query(sql(CHECK_IN_PHONES))
        await db.query(sql(PUSH))
        await db.query(sql(PUSH_CLAIM))
        await db.query(sql(APP_ATTEST))
        await db.query(sql(FACE))
        await db.query(sql(FACE_REVIEWS))
        await db.query(sql(BRAND_COLOUR))
        await db.query(sql(RECORDS))
        await db.query(sql(RECORDS_KEPT))
        await db.query(sql(RECORDS_COMPAT_DROPPED))
        await db.query(sql(CLIENT_NAMES))
        await db.query(sql(CLIENT_NAMES_IN_DATABASE))
        await db.query(sql(LOCATIONS_GRANTED))
        await db.query(sql(LISTS_GRANTED))
        await db.query(sql(CHARGES_GRANTED))
        await db.query(sql(CASH_ADVANCES))
        await db.query(sql(CASH_ADVANCES_GRANTED))
        await db.query(sql(DAYOFF_REQUEST_GRANTED))
        await db.query(sql(USERNAME_CODES))
        await db.query(sql(KEPT_SESSION))
        await db.query(sql(COST_NAMES_FROM_LIST))
        await db.query(sql(CONFIRM_HIGH_RISK))
        await db.query(sql(TERMINALS_SETUP))
        await db.query(sql(TERMINALS_GRANTED))
        await db.query(sql(MISSIONS_GRANTED))
        await db.query(sql(TERMINAL_CONNECTION))
        await db.query(sql(CLIENT_PORTAL_ADDON))
        await db.query(sql(TAX_VIEW_GRANTED))
        await db.query(sql(TAX_MANAGE_GRANTED))
        await db.query(sql(CLIENT_ACCOUNTS))
        await db.query(sql(CLIENT_ACCOUNTS_GRANTED))
        await db.query(sql(WHATSAPP_NUMBER))
        await db.query(sql(TAX_UPDATE_EMAILS))
        await db.query(sql(NAMES_IN_ARABIC))
        await db.query(sql(CONTRACT_START_GRANTED))
        await db.query(sql(OWNERS))
        await db.query(sql(PAYDAY_AND_CLOSE))
        await db.query(sql(SETTLED_DAYS))
        await db.query(sql(REVIEW_ACCESS_GRANTED))
        await db.query(sql(SALARY_ADVANCE_POLICY))
        await db.query(sql(PERMISSION_LEFT))
        await db.query(grantOnly(SALARY_ADVANCE_APPROVE_GRANTED))
        await db.query(grantOnly(SALARY_ADVANCE_MANAGE_GRANTED))
        await db.query(sql(WORK_RATINGS))
        await db.query(sql(EXPENSES))
        await db.query(sql(EXPENSES_GRANTED))
        await db.query(sql(WHATS_NEW_SWITCH))
        await db.query(sql(TASK_CHECK_INS))
        await db.query(sql(EMPLOYEE_APPRAISAL))
        await db.query(sql(OPTIONAL_RATINGS))
        await db.query(sql(CUSTODY_FOR_PURPOSES))
        // Its Company column only, of the pay-back ways' type: the tables it also changes aren't built here.
        await db.query(`CREATE TYPE "ExpensePayWay" AS ENUM ('CUSTODY', 'CASH', 'PAYSLIP')`)
        await db.query(sql(REIMBURSEMENT_METHODS).split(';')[0])
        // Only the company's switch: the roles never touch client expenses.
        await db.query(sql(CLIENT_EXPENSES).split(';')[0])
        await db.query(sql(CLIENT_EXPENSE_PERMISSIONS))
        await db.query(sql(TASK_REQUEST_PERMISSIONS))
        await db.query(sql(CASH_ACCOUNT_PERMISSIONS))
        await db.query(fromWith(CLIENT_FEE_PERMISSION, "WITH approving AS").split("UPDATE \"RoleTemplate\"")[0])
        await db.query(fromWith(STATEMENT_PERMISSIONS, "WITH granted AS"))
        await db.query(sql(CLIENT_NOTIFICATIONS))
        await db.query(sql(RECORD_SHARING))
        await db.query(sql(CLIENT_TWO_FACTOR))
        await db.query(sql(AUDIT_LOG_BASE))
        await db.query(sql(COMPANY_REPORTS))
        await db.query(sql(DEVICE_NOTICES))
        // A Team Leader sees its team's performance by then (§7.38), from the rating permissions this database gives in withLaterGrants.
        await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) SELECT id, 'employees.view_appraisal', 'TEAM' FROM "Role" WHERE "builtIn" = 'TEAM_LEADER' ON CONFLICT DO NOTHING`)
        await db.query(dashboardSections())
        await db.query(sql(TAX_SERVER))
        await db.query(sql(TAX_SERVER_PERMISSION))
        await db.query(sql(TAX_CLAIMS_SOURCE))
        await db.query(sql(TAX_NOTICES_AUTOMATIC))
        await db.query(sql(CLIENT_STAFF))
        prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) })
        // The services that manage roles use the application's client; point it
        // here before its first use (it is built lazily).
        process.env.POSTGRES_PRISMA_URL = url.toString()
    }, 60_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await (await import("@/lib/prisma")).prisma.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: ADMIN_URL })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${dbName}`)
        await admin.end()
    })

    const refused = async (statement: string) => {
        await expect(db.query(statement)).rejects.toThrow()
    }
    const roleOf = (company: string, builtIn: string) =>
        `(SELECT id FROM "Role" WHERE "companyId" = '${company}' AND "builtIn" = '${builtIn}')`

    // The services read and write a company, a person and the system's
    // settings whole, so a column the schema has and this database lacks
    // fails every test that touches one, with a message about the column, not
    // the test. Three did, from Company.brandColour on.
    it("builds a company, a person and the system's settings with every column the schema has", async () => {
        const { Prisma } = await import("@prisma/client")
        const missing: Record<string, string[]> = {}
        for (const table of ["Company", "User", "SystemSettings"]) {
            const model = Prisma.dmmf.datamodel.models.find(m => m.name === table)!
            const wanted = model.fields.filter(f => f.kind === "scalar" || f.kind === "enum").map(f => f.dbName ?? f.name)
            const { rows } = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [table])
            const has = new Set(rows.map(r => r.column_name))
            const lacking = wanted.filter(column => !has.has(column))
            if (lacking.length) missing[table] = lacking
        }
        expect(missing).toEqual({})
    })

    describe("the migration", () => {
        it("gives every company its three built-in roles, with the built-in grants", async () => {
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.permission, g.scope
                FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id`)
            for (const company of ["c1", "c2"]) {
                for (const builtIn of ["ADMIN", "TEAM_LEADER", "EMPLOYEE"] as const) {
                    // As the grant for companies already there writes them:
                    // clients.manage, which the migrations gave the Admin, and
                    // the others split since, as their parts (PR 385); and
                    // with what's given since to whoever holds a part (PR 450).
                    const grants = grantsFromRows(withLaterGrants(asParts(rows.filter(r => r.companyId === company && r.builtIn === builtIn))))
                    const now = Object.fromEntries(Object.entries(BUILT_IN_GRANTS[builtIn]).filter(([permission]) => !GRANTED_LATER.includes(permission)))
                    expect(grants, `${company} ${builtIn}`).toEqual(now)
                }
            }
        })

        it("gives every role Create task requests for its own, and Approve task requests to the built-in Admin role only (§7.50)", async () => {
            const { rows } = await db.query(`
                SELECT r."builtIn",
                       (SELECT g."scope"::text FROM "RoleGrant" g WHERE g."roleId" = r."id" AND g."permission" = 'task_requests.create') AS "create",
                       (SELECT g."scope"::text FROM "RoleGrant" g WHERE g."roleId" = r."id" AND g."permission" = 'task_requests.approve') AS "approve"
                FROM "Role" r`)
            expect(rows.length).toBeGreaterThan(0)
            for (const row of rows) {
                expect(row.create, String(row.builtIn)).toBe("OWN")
                expect(row.approve, String(row.builtIn)).toBe(row.builtIn === "ADMIN" ? "COMPANY" : null)
            }
        })

        it("later gives the built-in Admin role the settings and attendance permissions, has its holders reload, and shows no company its settings", async () => {
            // ATTENDANCE_PLAN.md §5.2: the grants open nothing while the switch is off.
            // Five later grants to the Admin role (settings, attendance, attendance requests, check-in phones, face verification), each a reload.
            // And one for every built-in role: clients.* became records.* (CLIENTS_PLAN.md §0.2).
            // And one for the Admin and Team Leader roles: locations.* (CLIENTS_PLAN.md §2.9).
            // And one for every built-in role: lists.* (CLIENTS_PLAN.md §5.10).
            // And one for the Admin and Team Leader roles: charges.* (CLIENTS_PLAN.md §6.8).
            // And one for the Admin and Team Leader roles: cash_advances.* (CLIENTS_PLAN.md §7.8).
            // And one for the Team Leader and Employee roles: dayoff.request (UI_PLAN.md §2.3, part 2b).
            // And one for the Admin role: attendance.manage_terminals (ATTENDANCE_PLAN.md §17.10, PR 278).
            // And one for the Admin role: attendance.approve_missions (ATTENDANCE_PLAN.md §6.10, PR 284).
            // And one for the Admin role: tax.view (CLIENT_PORTAL_PLAN.md §12 step 2c, PR 312).
            // And one for the Admin role: tax.manage (CLIENT_PORTAL_PLAN.md §12 step 3d, PR 317).
            // And one for the Admin role: client_accounts.manage (CLIENT_PORTAL_PLAN.md §12 step 6d, PR 330).
            // And one for the Admin role: employees.edit_contract_start (LATER_CHANGES_PLAN.md §7.2, PR 425).
            // And one for the Admin role, which holds Assign roles: employees.review_access (LATER_CHANGES_PLAN.md §7.15, PR 439).
            // And one for the Admin role: salary_advances.approve (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452).
            // And one for the Admin role: salary_advances.manage (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454).
            // And one for every built-in role: expenses.* (LATER_CHANGES_PLAN.md §7.25, step 25a).
            // And one for the Admin and Team Leader roles: client_expenses.* (LATER_CHANGES_PLAN.md §7.46).
            // And one for every built-in role: task_requests.* (LATER_CHANGES_PLAN.md §7.50).
            // And one for every built-in role: cash_advances.hold and cash_accounts.* (§7.51).
            // And one for the Admin role, which approves client expenses company-wide: client_fees.approve (§7.61).
            // And one for the Admin role: client_statements.* (CLIENT_PORTAL_ROUND_2_PLAN.md §2).
            // And one for the Admin and Team Leader roles, which edit records: records.share (CLIENT_PORTAL_ROUND_2_PLAN.md §3, PR 570).
            // And one for every role: dashboard.* (LATER_CHANGES_PLAN.md §7.74).
            // And one for the Admin role: tax.manage_server (TAX_SERVER_PLAN.md).
            // And one for the Admin role: clients.view_all (CLIENTS_PLAN.md §9.2).
            const { rows: roles } = await db.query(`SELECT "companyId", "builtIn", version FROM "Role" ORDER BY "companyId", "builtIn"`)
            const version = { ADMIN: 31, TEAM_LEADER: 13, EMPLOYEE: 8 } as Record<string, number>
            for (const role of roles) expect(role.version, `${role.companyId} ${role.builtIn}`).toBe(version[role.builtIn])
            const { rows: companies } = await db.query(`SELECT "adminSettingsEnabled", "adminSettingsTabs" FROM "Company"`)
            expect(companies).toEqual([
                { adminSettingsEnabled: false, adminSettingsTabs: [] },
                { adminSettingsEnabled: false, adminSettingsTabs: [] },
            ])
        })

        it("gives every built-in Admin role Set up fingerprint terminals once: run again, nobody reloads (PR 278)", async () => {
            // A new company's Admin role holds it from PR 277, so the
            // migration leaves it as it is, its holders keeping their grants.
            const versions = `SELECT id, version FROM "Role" ORDER BY id`
            const { rows: before } = await db.query(versions)
            await db.query(sql(TERMINALS_GRANTED))
            const { rows: after } = await db.query(versions)
            expect(after).toEqual(before)
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE g.permission = 'attendance.manage_terminals' ORDER BY r."companyId"`)
            expect(rows).toEqual([
                { companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" },
                { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" },
            ])
        })

        it("gives every built-in Admin role Decide missions once: run again, nobody reloads (PR 284)", async () => {
            // A new company's Admin role holds it from PR 283, so the
            // migration leaves it as it is, its holders keeping their grants.
            const versions = `SELECT id, version FROM "Role" ORDER BY id`
            const { rows: before } = await db.query(versions)
            await db.query(sql(MISSIONS_GRANTED))
            const { rows: after } = await db.query(versions)
            expect(after).toEqual(before)
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE g.permission = 'attendance.approve_missions' ORDER BY r."companyId"`)
            expect(rows).toEqual([
                { companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" },
                { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" },
            ])
        })

        it("gives every built-in Admin role See clients' tax position once: run again, nobody reloads (PR 312)", async () => {
            // A new company's Admin role holds it from PR 311, so the
            // migration leaves it as it is, its holders keeping their grants.
            const versions = `SELECT id, version FROM "Role" ORDER BY id`
            const { rows: before } = await db.query(versions)
            await db.query(sql(TAX_VIEW_GRANTED))
            const { rows: after } = await db.query(versions)
            expect(after).toEqual(before)
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE g.permission = 'tax.view' ORDER BY r."companyId"`)
            expect(rows).toEqual([
                { companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" },
                { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" },
            ])
        })

        it("gives every built-in Admin role Update clients' tax position once: run again, nobody reloads (PR 317)", async () => {
            // A new company's Admin role holds it from PR 315, so the
            // migration leaves it as it is, its holders keeping their grants.
            const versions = `SELECT id, version FROM "Role" ORDER BY id`
            const { rows: before } = await db.query(versions)
            await db.query(sql(TAX_MANAGE_GRANTED))
            const { rows: after } = await db.query(versions)
            expect(after).toEqual(before)
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE g.permission = 'tax.manage' ORDER BY r."companyId"`)
            expect(rows).toEqual([
                { companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" },
                { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" },
            ])
            // What it brings with it, seeing the tax position, is each of those roles' already (PR 312).
            const { rows: seeing } = await db.query(`
                SELECT count(*)::int AS roles FROM "Role" r
                WHERE EXISTS (SELECT 1 FROM "RoleGrant" g WHERE g."roleId" = r.id AND g.permission = 'tax.manage')
                  AND NOT EXISTS (SELECT 1 FROM "RoleGrant" g WHERE g."roleId" = r.id AND g.permission = 'tax.view')`)
            expect(seeing).toEqual([{ roles: 0 }])
        })

        it("gives every built-in Admin role Manage who signs in for a client once: run again, nobody reloads (PR 330)", async () => {
            // A new company's Admin role holds it from PR 322, so the
            // migration leaves it as it is, its holders keeping their grants.
            const versions = `SELECT id, version FROM "Role" ORDER BY id`
            const { rows: before } = await db.query(versions)
            await db.query(sql(CLIENT_ACCOUNTS_GRANTED))
            const { rows: after } = await db.query(versions)
            expect(after).toEqual(before)
            const { rows } = await db.query(`
                SELECT r."companyId", r."builtIn", g.scope FROM "Role" r JOIN "RoleGrant" g ON g."roleId" = r.id
                WHERE g.permission = 'client_accounts.manage' ORDER BY r."companyId"`)
            expect(rows).toEqual([
                { companyId: "c1", builtIn: "ADMIN", scope: "COMPANY" },
                { companyId: "c2", builtIn: "ADMIN", scope: "COMPANY" },
            ])
            // What it brings with it, seeing clients, is each of those roles' already.
            const { rows: seeing } = await db.query(`
                SELECT count(*)::int AS roles FROM "Role" r
                WHERE EXISTS (SELECT 1 FROM "RoleGrant" g WHERE g."roleId" = r.id AND g.permission = 'client_accounts.manage')
                  AND NOT EXISTS (SELECT 1 FROM "RoleGrant" g WHERE g."roleId" = r.id AND g.permission = 'clients.view')`)
            expect(seeing).toEqual([{ roles: 0 }])
        })

        it("writes every split permission as its parts, in each role and template, the wider scope kept, nobody gaining or losing anything: run again, nobody reloads (PR 385)", async () => {
            // A company's own roles, each holding a part of obligations.manage
            // already: one wider than it, one narrower; and a template naming
            // one wider too.
            await db.query(`
                INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES
                    ('split-wider', 'c1', 'Split, a part wider', 'TEAM_LEADER', now()),
                    ('split-narrower', 'c1', 'Split, a part narrower', 'TEAM_LEADER', now());
                INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES
                    ('split-wider', 'obligations.view', 'COMPANY'), ('split-wider', 'obligations.manage', 'TEAM'), ('split-wider', 'obligations.delete', 'COMPANY'),
                    ('split-narrower', 'obligations.view', 'COMPANY'), ('split-narrower', 'obligations.manage', 'COMPANY'), ('split-narrower', 'obligations.approve', 'TEAM');
                INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES ('split-template', 'Split template', 'EMPLOYEE',
                    '[{"permission":"clients.view","scope":"COMPANY"},{"permission":"clients.manage","scope":"COMPANY"},{"permission":"locations.add","scope":"COMPANY"},{"permission":"obligations.manage","scope":"TEAM"},{"permission":"obligations.delete","scope":"COMPANY"}]', now());
            `)
            try {
                const OLD = ["lists.manage", "obligations.manage", "clients.manage", "locations.add", "locations.manage", "charges.manage", "client_accounts.manage", "salary_adjustments.manage", "settlements.manage"]
                const read = async () => {
                    const { rows } = await db.query(`SELECT "roleId", permission, scope FROM "RoleGrant" ORDER BY "roleId", permission`)
                    const byRole = new Map<string, { permission: string; scope: string }[]>()
                    for (const r of rows) byRole.set(r.roleId, [...(byRole.get(r.roleId) ?? []), { permission: r.permission, scope: r.scope }])
                    return byRole
                }
                const versions = `SELECT id, version FROM "Role" ORDER BY id`
                const before = await read()
                const { rows: versionsBefore } = await db.query(versions)
                const holding = new Set([...before].filter(([, grants]) => grants.some(g => OLD.includes(g.permission))).map(([id]) => id))
                expect(holding.size).toBeGreaterThan(2)

                await db.query(sql(SPLIT_GRANTED))
                const after = await read()
                // Nothing old is left, and every role is read as it was.
                const { rows: left } = await db.query(`SELECT count(*)::int AS n FROM "RoleGrant" WHERE permission = ANY($1)`, [OLD])
                expect(left).toEqual([{ n: 0 }])
                for (const [id, grants] of before) expect(grantsFromRows(after.get(id) as any), id).toEqual(grantsFromRows(asParts(grants)))
                // The wider scope is kept, either way round.
                const scopeOf = (role: string, permission: string) => after.get(role)?.find(g => g.permission === permission)?.scope
                expect(["create", "edit", "approve", "delete"].map(p => scopeOf("split-wider", `obligations.${p}`))).toEqual(["TEAM", "TEAM", "TEAM", "COMPANY"])
                expect(["create", "edit", "approve", "delete"].map(p => scopeOf("split-narrower", `obligations.${p}`))).toEqual(["COMPANY", "COMPANY", "COMPANY", "COMPANY"])
                // Those whose rows changed reload, once; nobody else does.
                const { rows: versionsAfter } = await db.query(versions)
                for (const { id, version } of versionsAfter) {
                    const was = versionsBefore.find((r: { id: string }) => r.id === id).version
                    expect(version, id).toBe(holding.has(id) ? was + 1 : was)
                }
                // A template names the parts instead, at the same scope, the
                // wider kept.
                const { rows: template } = await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = 'split-template'`)
                expect([...template[0].grants].sort((a: any, b: any) => a.permission.localeCompare(b.permission))).toEqual([
                    { permission: "clients.create", scope: "COMPANY" }, { permission: "clients.delete", scope: "COMPANY" },
                    { permission: "clients.edit", scope: "COMPANY" }, { permission: "clients.view", scope: "COMPANY" },
                    { permission: "locations.create", scope: "COMPANY" },
                    { permission: "obligations.approve", scope: "TEAM" }, { permission: "obligations.create", scope: "TEAM" },
                    { permission: "obligations.delete", scope: "COMPANY" }, { permission: "obligations.edit", scope: "TEAM" },
                ])

                // Run again, it finds nothing.
                const { rows: templateBefore } = await db.query(`SELECT "updatedAt" FROM "RoleTemplate" WHERE id = 'split-template'`)
                await db.query(sql(SPLIT_GRANTED))
                expect((await db.query(versions)).rows).toEqual(versionsAfter)
                expect(await read()).toEqual(after)
                expect((await db.query(`SELECT "updatedAt" FROM "RoleTemplate" WHERE id = 'split-template'`)).rows).toEqual(templateBefore)
            } finally {
                await db.query(`DELETE FROM "RoleTemplate" WHERE id = 'split-template'; DELETE FROM "Role" WHERE id IN ('split-wider', 'split-narrower')`)
            }
        })

        it("puts everyone on the built-in role matching theirs, and the Super Admin and company-less on none", async () => {
            const { rows } = await db.query(`
                SELECT u.id, r."builtIn", r."companyId" FROM "User" u LEFT JOIN "Role" r ON r.id = u."roleId" ORDER BY u.id`)
            expect(rows).toEqual([
                { id: "a1", builtIn: "ADMIN", companyId: "c1" },
                { id: "e1", builtIn: "EMPLOYEE", companyId: "c1" },
                { id: "e2", builtIn: "EMPLOYEE", companyId: "c2" },
                { id: "lone", builtIn: null, companyId: null },
                { id: "sa", builtIn: null, companyId: null },
                { id: "t1", builtIn: "TEAM_LEADER", companyId: "c1" },
            ])
        })
    })

    describe("what the database refuses", () => {
        it("a role whose base is not the person's role", () =>
            refused(`UPDATE "User" SET "roleId" = ${roleOf("c1", "ADMIN")} WHERE id = 'e1'`))
        it("a role changed without the role that sets it", () =>
            refused(`UPDATE "User" SET role = 'TEAM_LEADER' WHERE id = 'e2'`))
        it("another company's role", () =>
            refused(`UPDATE "User" SET "roleId" = ${roleOf("c2", "EMPLOYEE")} WHERE id = 'e1'`))
        it("a move to another company that keeps the old company's role", () =>
            refused(`UPDATE "User" SET "companyId" = 'c2', "teamLeaderId" = NULL WHERE id = 'e1'`))
        it("an account in a company with no role", () =>
            refused(`UPDATE "User" SET "roleId" = NULL WHERE id = 'e1'`))
        it("changing a held role's base role", () =>
            refused(`UPDATE "Role" SET "baseRole" = 'TEAM_LEADER', "builtIn" = NULL WHERE id = ${roleOf("c1", "EMPLOYEE")}`))
        it("deleting a held role", () =>
            refused(`DELETE FROM "Role" WHERE id = ${roleOf("c1", "EMPLOYEE")}`))
        it("a role based on the Super Admin", () =>
            refused(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-x', 'c1', 'God', 'SUPER_ADMIN', now())`))
    })

    describe("the services write what the database accepts", () => {
        it("seed a new company's built-in roles", async () => {
            await db.query(`INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c3', 'Three', now())`)
            await RoleService.seedBuiltInRoles(prisma, "c3")
            const { rows } = await db.query(`SELECT "builtIn", name FROM "Role" WHERE "companyId" = 'c3' ORDER BY name`)
            expect(rows).toEqual([
                { builtIn: "ADMIN", name: "Admin" },
                { builtIn: "EMPLOYEE", name: "Employee" },
                { builtIn: "TEAM_LEADER", name: "Team Leader" },
            ])
        })

        it("hire onto a company's built-in role", async () => {
            const assignment = await RoleAssignmentService.builtIn(prisma, "EMPLOYEE", "c3")
            await prisma.user.create({
                data: { id: "n1", email: "n1@x", password: "p", firstName: "N", lastName: "1", username: "n1", lastDayOffResetYear: 2026, companyId: "c3", ...assignment },
            })
            const token = await RoleService.forToken("n1", prisma)
            expect(decodeGrants(token.grants)).toEqual(BUILT_IN_GRANTS.EMPLOYEE)
        })

        it("promote, moving role and role together", async () => {
            const assignment = await RoleAssignmentService.builtIn(prisma, "TEAM_LEADER", "c3")
            await prisma.user.update({ where: { id: "n1" }, data: assignment })
            expect(decodeGrants((await RoleService.forToken("n1", prisma)).grants)).toEqual(BUILT_IN_GRANTS.TEAM_LEADER)
        })

        it("move to another company, onto that company's role", async () => {
            const assignment = await RoleAssignmentService.builtIn(prisma, "TEAM_LEADER", "c1")
            await prisma.user.update({ where: { id: "n1" }, data: { companyId: "c1", ...assignment } })
            const { rows } = await db.query(`SELECT r."companyId" FROM "User" u JOIN "Role" r ON r.id = u."roleId" WHERE u.id = 'n1'`)
            expect(rows).toEqual([{ companyId: "c1" }])
        })

        it("give the Super Admin and a company-less account no role, and no grants", async () => {
            expect(await RoleAssignmentService.builtIn(prisma, "SUPER_ADMIN", "c1")).toEqual({ role: "SUPER_ADMIN", roleId: null })
            expect(await RoleAssignmentService.builtIn(prisma, "ADMIN", null)).toEqual({ role: "ADMIN", roleId: null })
            expect(await RoleService.forToken("sa", prisma)).toEqual({ roleId: null, roleVersion: 0, grants: "" })
        })

        it("find who holds a permission by their role's grants", async () => {
            const who = async (where: object) =>
                (await prisma.user.findMany({ where, select: { id: true }, orderBy: { id: "asc" } })).map(u => u.id)
            expect(await who({ companyId: "c1", ...holdersOf("dayoff.approve", "COMPANY") })).toEqual(["a1"])
            expect(await who({ companyId: "c1", ...holdersOf("tasks.review", "TEAM") })).toEqual(["n1", "t1"])
            expect(await who({ companyId: "c1", ...holdersOf("records.view") })).toEqual(["a1", "e1", "n1", "t1"])
        })

        it("keep a company's last Admin at work (rule 8)", async () => {
            // In c1, a1 is the only Admin.
            for (const next of [{ status: "SUSPENDED" }, { status: "ARCHIVED" }, { status: "DELETED" }, { companyId: "c3" }, { roleId: "someone-else" }]) {
                await expect(RoleAssignmentService.keepsAnAdmin(prisma, "a1", next), JSON.stringify(next)).rejects.toThrow("LAST_ADMIN")
            }
            // Presence is not leaving: OFFLINE keeps them at work.
            await expect(RoleAssignmentService.keepsAnAdmin(prisma, "a1", { status: "OFFLINE" })).resolves.toBeUndefined()
            // Somebody who is not an Admin is not this rule's business.
            await expect(RoleAssignmentService.keepsAnAdmin(prisma, "e1", { status: "SUSPENDED" })).resolves.toBeUndefined()
            // A second Admin at work, and the first may go.
            const assignment = await RoleAssignmentService.builtIn(prisma, "ADMIN", "c1")
            await prisma.user.create({ data: { id: "a1b", email: "a1b@x", password: "p", firstName: "A", lastName: "B", username: "a1b", lastDayOffResetYear: 2026, companyId: "c1", status: "ACTIVE", ...assignment } })
            await expect(RoleAssignmentService.keepsAnAdmin(prisma, "a1", { status: "SUSPENDED" })).resolves.toBeUndefined()
            // …unless that second one is not at work.
            await prisma.user.update({ where: { id: "a1b" }, data: { status: "SUSPENDED" } })
            await expect(RoleAssignmentService.keepsAnAdmin(prisma, "a1", { status: "SUSPENDED" })).rejects.toThrow("LAST_ADMIN")
        })

        it("give a company with no roles at all its built-in ones — one made while the migration ran", async () => {
            await db.query(`INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c4', 'Made mid-deploy', now())`)
            const assignment = await RoleAssignmentService.builtIn(prisma, "EMPLOYEE", "c4")
            expect(assignment.roleId).toBeTruthy()
            const { rows } = await db.query(`SELECT count(*)::int AS n FROM "Role" WHERE "companyId" = 'c4'`)
            expect(rows[0].n).toBe(3)
        })

        it("refuse a company missing only some of them, rather than write a null", async () => {
            await db.query(`INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c5', 'Broken', now())`)
            await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "builtIn", "updatedAt") VALUES ('r-c5', 'c5', 'Admin', 'ADMIN', 'ADMIN', now())`)
            await expect(RoleAssignmentService.builtIn(prisma, "EMPLOYEE", "c5")).rejects.toThrow("BUILT_IN_ROLE_MISSING")
        })
    })

    describe("managing roles (B3)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        // Every change is audited under the Super Admin who made it, and the
        // audit row's foreign key wants that account to exist.
        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
        })
        const auditOf = async (entityId: string) =>
            (await db.query(`SELECT action, details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [entityId])).rows

        it("creates a role from scratch, with what its grants need added", async () => {
            const role = await RoleService.create({ companyId: "c2", name: "Accountant", baseRole: "EMPLOYEE", grants: [{ permission: "payroll.approve", scope: "COMPANY" }] }, sa)
            expect(role.grants).toEqual([
                { permission: "salary.view", scope: "COMPANY" },
                { permission: "payroll.view", scope: "COMPANY" },
                { permission: "payroll.approve", scope: "COMPANY" },
            ])
            expect(role).toMatchObject({ builtIn: null, holders: 0, isDefault: false, locked: false, version: 1 })
            expect((await auditOf(role.id)).map(a => a.action)).toEqual(["CREATE_ROLE"])
        })

        it("creates one as a copy of a template", async () => {
            const template = await RoleTemplateService.create({ name: "HR Officer", baseRole: "EMPLOYEE", grants: [{ permission: "dayoff.approve", scope: "COMPANY" }] }, sa)
            const role = await RoleService.create({ companyId: "c2", name: "HR", fromTemplateId: template.id }, sa)
            expect(role).toMatchObject({ baseRole: "EMPLOYEE", copiedFromTemplateId: template.id })
            expect(role.grants.map(g => g.permission)).toEqual(["dayoff.view", "dayoff.approve"])
            // A copy, never a link: changing the template changes no company.
            await RoleTemplateService.update({ id: template.id, grants: [] }, sa)
            expect((await RoleService.getById(role.id)).grants.map(g => g.permission)).toEqual(["dayoff.view", "dayoff.approve"])
        })

        it("refuses grants the catalogue does not allow", async () => {
            await expect(RoleService.create({ companyId: "c2", name: "Bad", baseRole: "EMPLOYEE", grants: [{ permission: "payroll.approve", scope: "TEAM" }] }, sa))
                .rejects.toThrow("INVALID_GRANTS")
        })

        it("locks the built-in Admin role", async () => {
            const admin = (await RoleService.listForCompany("c2")).find(r => r.builtIn === "ADMIN")!
            expect(admin.locked).toBe(true)
            await expect(RoleService.update({ id: admin.id, grants: [] }, sa)).rejects.toThrow("ROLE_LOCKED")
            await expect(RoleService.update({ id: admin.id, name: "Boss" }, sa)).rejects.toThrow("ROLE_LOCKED")
        })

        it("lets only what Home shows change in it, and refuses that with anything else (LATER_CHANGES_PLAN.md §7.74)", async () => {
            const admin = (await RoleService.listForCompany("c2")).find(r => r.builtIn === "ADMIN")!
            const rest = admin.grants.filter(g => !g.permission.startsWith("dashboard."))
            const home = [{ permission: "dashboard.decisions", scope: "COMPANY" }, { permission: "dashboard.pay", scope: "OWN" }]
            try {
                const saved = await RoleService.update({ id: admin.id, grants: [...rest, ...home] }, sa)
                expect(saved.grants.filter(g => g.permission.startsWith("dashboard."))).toEqual(home)
                // What only a built-in role holds stays too, though the editor never gives it.
                expect(saved.grants.filter(g => !g.permission.startsWith("dashboard."))).toEqual(rest)
                expect(saved.version).toBe(admin.version + 1)
                // One fewer of the others, or one narrower, isn't what Home shows.
                await expect(RoleService.update({ id: admin.id, grants: [...rest.slice(1), ...home] }, sa)).rejects.toThrow("ROLE_LOCKED")
                await expect(RoleService.update({ id: admin.id, grants: [...rest.map(g => g.permission === "tasks.view" ? { ...g, scope: "TEAM" } : g), ...home] }, sa)).rejects.toThrow("ROLE_LOCKED")
                await expect(RoleService.update({ id: admin.id, grants: [...rest, { permission: "dashboard.records", scope: "OWN" }] }, sa)).rejects.toThrow("INVALID_GRANTS")
            } finally {
                await RoleService.update({ id: admin.id, grants: admin.grants }, sa)
            }
        })

        it("starts no role with the audit log, and gives it to the built-in Admin and to any other only when the Super Admin does (the owner, 31 December)", async () => {
            const roles = await RoleService.listForCompany("c2")
            expect(roles.filter(r => r.grants.some(g => g.permission === "audit.view"))).toEqual([])
            const log = { permission: "audit.view", scope: "COMPANY" }
            const admin = roles.find(r => r.builtIn === "ADMIN")!
            const other = await RoleService.create({ companyId: "c2", name: "Follow-up", baseRole: "EMPLOYEE", grants: [] }, sa)
            try {
                const saved = await RoleService.update({ id: admin.id, grants: [...admin.grants, log] }, sa)
                expect(saved.grants).toContainEqual(log)
                expect(saved.grants.filter(g => g.permission !== "audit.view")).toEqual(admin.grants)
                expect(saved.version).toBe(admin.version + 1)
                // With anything else, still refused.
                await expect(RoleService.update({ id: admin.id, grants: [...admin.grants.slice(1), log] }, sa)).rejects.toThrow("ROLE_LOCKED")
                // Another without salaries is told what it does less.
                await expect(RoleService.update({ id: other.id, grants: [log] }, sa)).rejects.toThrow()
                expect((await RoleService.update({ id: other.id, grants: [log], acknowledgeLess: true }, sa)).grants).toEqual([log])
            } finally {
                await RoleService.delete(other.id, sa)
                expect((await RoleService.update({ id: admin.id, grants: admin.grants }, sa)).grants).toEqual(admin.grants)
            }
        })

        it("lets a company's Employee role hold different grants, but not a new name or base", async () => {
            const employee = (await RoleService.listForCompany("c2")).find(r => r.builtIn === "EMPLOYEE")!
            await expect(RoleService.update({ id: employee.id, name: "Staff" }, sa)).rejects.toThrow("ROLE_BUILT_IN_FIXED")
            await expect(RoleService.delete(employee.id, sa)).rejects.toThrow("ROLE_BUILT_IN_FIXED")
            const updated = await RoleService.update({ id: employee.id, grants: [{ permission: "records.view", scope: "COMPANY" }] }, sa)
            expect(updated.grants).toEqual([{ permission: "records.view", scope: "COMPANY" }])
            // What its holders may do changed, so their sessions reload (§4.4)…
            expect(updated.version).toBe(employee.version + 1)
            const token = await RoleService.forToken("e2", prisma)
            expect(decodeGrants(token.grants)).toEqual({ "records.view": "COMPANY" })
            expect(token.roleVersion).toBe(updated.version)
            // …and the change is audited, before and after.
            const [audit] = (await auditOf(employee.id)).filter(a => a.action === "UPDATE_ROLE")
            // Its built-in grants, before.
            expect(audit.details.before.grants).toHaveLength(Object.keys(BUILT_IN_GRANTS.EMPLOYEE).length)
            expect(audit.details.after.grants).toEqual([{ permission: "records.view", scope: "COMPANY" }])
            expect(audit.details.holders).toBe(1)
        })

        it("signs holders out at once when asked to apply now", async () => {
            const employee = (await RoleService.listForCompany("c2")).find(r => r.builtIn === "EMPLOYEE")!
            const before = (await db.query(`SELECT "sessionVersion" FROM "User" WHERE id = 'e2'`)).rows[0].sessionVersion
            await RoleService.update({ id: employee.id, grants: [], applyNow: true }, sa)
            const after = (await db.query(`SELECT "sessionVersion" FROM "User" WHERE id = 'e2'`)).rows[0].sessionVersion
            expect(after).toBe(before + 1)
        })

        it("does not bump a role's version for a new name alone", async () => {
            const role = await RoleService.create({ companyId: "c2", name: "Clerk", baseRole: "EMPLOYEE", grants: [] }, sa)
            expect((await RoleService.update({ id: role.id, name: "Senior Clerk" }, sa)).version).toBe(role.version)
        })

        it("refuses moving a held role's base, and deleting it", async () => {
            const role = await RoleService.create({ companyId: "c2", name: "Supervisor", baseRole: "EMPLOYEE", grants: [] }, sa)
            await prisma.user.update({ where: { id: "e2" }, data: { roleId: role.id } })
            await expect(RoleService.update({ id: role.id, baseRole: "TEAM_LEADER" }, sa)).rejects.toThrow("ROLE_HELD")
            await expect(RoleService.delete(role.id, sa)).rejects.toThrow("ROLE_HELD")
            const employee = (await RoleService.listForCompany("c2")).find(r => r.builtIn === "EMPLOYEE")!
            await prisma.user.update({ where: { id: "e2" }, data: { roleId: employee.id } })
            // Unheld, it may be rebased, and deleted.
            expect((await RoleService.update({ id: role.id, baseRole: "TEAM_LEADER" }, sa)).baseRole).toBe("TEAM_LEADER")
            await RoleService.delete(role.id, sa)
            await expect(RoleService.getById(role.id)).rejects.toThrow("ROLE_NOT_FOUND")
        })

        it("keeps a company's default role its own, and not Admin-based", async () => {
            const role = await RoleService.create({ companyId: "c2", name: "Trainee", baseRole: "EMPLOYEE", grants: [] }, sa)
            await db.query(`UPDATE "Company" SET "defaultRoleId" = $1 WHERE id = 'c2'`, [role.id])
            expect((await RoleService.getById(role.id)).isDefault).toBe(true)
            await expect(RoleService.delete(role.id, sa)).rejects.toThrow("ROLE_IS_DEFAULT")
            await expect(RoleService.update({ id: role.id, baseRole: "ADMIN" }, sa)).rejects.toThrow("DEFAULT_ROLE_ADMIN")
            // The database refuses both too.
            await refused(`UPDATE "Role" SET "baseRole" = 'ADMIN' WHERE id = '${role.id}'`)
            await refused(`UPDATE "Company" SET "defaultRoleId" = ${roleOf("c1", "EMPLOYEE")} WHERE id = 'c2'`)
            await refused(`UPDATE "Company" SET "defaultRoleId" = ${roleOf("c2", "ADMIN")} WHERE id = 'c2'`)
            await db.query(`UPDATE "Company" SET "defaultRoleId" = NULL WHERE id = 'c2'`)
        })

        it("refuses a template based on the Super Admin", () =>
            refused(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES ('t-x', 'God', 'SUPER_ADMIN', '[]', now())`))
    })

    describe("handing roles out (B3)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        const superAdmin = sa.user
        // c1's Admin, with the grants their session carries.
        const admin = { id: "a1", role: "ADMIN", companyId: "c1", grants: builtInGrantsToken("ADMIN") }
        // Somebody on a narrower role that may assign: the rule-4 case.
        const deputy = { id: "t1", role: "TEAM_LEADER", companyId: "c1", grants: encodeGrants({ "employees.view": "COMPANY", "employees.assign_role": "COMPANY", "records.view": "COMPANY" }) }
        let hr: string, deputyAdmin: string, payroll: string
        const auditOf = async (entityId: string) =>
            (await db.query(`SELECT action, details FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [entityId])).rows
        const idOf = async (company: string, builtIn: string): Promise<string> =>
            (await db.query(`SELECT id FROM "Role" WHERE "companyId" = $1 AND "builtIn" = $2`, [company, builtIn])).rows[0].id

        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
            hr = (await RoleService.create({ companyId: "c1", name: "HR Officer", baseRole: "EMPLOYEE", grants: [{ permission: "dayoff.approve", scope: "COMPANY" }] }, sa)).id
            deputyAdmin = (await RoleService.create({ companyId: "c1", name: "Deputy Admin", baseRole: "ADMIN", grants: [{ permission: "employees.view", scope: "COMPANY" }] }, sa)).id
            payroll = (await RoleService.create({ companyId: "c1", name: "Clients desk", baseRole: "EMPLOYEE", grants: [{ permission: "records.view", scope: "COMPANY" }] }, sa)).id
        })

        it("gives a company's own role, with its base role, in a pair the database accepts", async () => {
            const assignment = await RoleAssignmentService.chosen(prisma, admin, hr, { companyId: "c1", userId: "e1" })
            expect(assignment).toEqual({ role: "EMPLOYEE", roleId: hr })
            await prisma.user.update({ where: { id: "e1" }, data: assignment })
            expect(decodeGrants((await RoleService.forToken("e1", prisma)).grants)).toEqual({ "dayoff.view": "COMPANY", "dayoff.approve": "COMPANY" })
            await prisma.user.update({ where: { id: "e1" }, data: await RoleAssignmentService.builtIn(prisma, "EMPLOYEE", "c1") })
        })

        it("refuses somebody their own role (rule 1)", () =>
            expect(RoleAssignmentService.chosen(prisma, admin, hr, { companyId: "c1", userId: "a1" })).rejects.toThrow("OWN_ROLE"))

        it("gives an ADMIN-based role only as the Super Admin (rule 2)", async () => {
            await expect(RoleAssignmentService.chosen(prisma, admin, deputyAdmin, { companyId: "c1", userId: "e1" })).rejects.toThrow("FORBIDDEN_ROLE_ASSIGNMENT")
            expect(await RoleAssignmentService.chosen(prisma, superAdmin, deputyAdmin, { companyId: "c1", userId: "e1" })).toEqual({ role: "ADMIN", roleId: deputyAdmin })
        })

        it("gives only that company's roles, and says the same of one that does not exist (rule 3)", async () => {
            const otherCompanys = await idOf("c2", "EMPLOYEE")
            expect(otherCompanys).toMatch(/^[0-9a-f-]{36}$/)
            await expect(RoleAssignmentService.chosen(prisma, superAdmin, otherCompanys, { companyId: "c1", userId: "e1" })).rejects.toThrow("ROLE_NOT_IN_COMPANY")
            await expect(RoleAssignmentService.chosen(prisma, admin, "no-such-role", { companyId: "c1", userId: "e1" })).rejects.toThrow("ROLE_NOT_IN_COMPANY")
        })

        it("gives only access the giver holds (rule 4)", async () => {
            await expect(RoleAssignmentService.chosen(prisma, deputy, hr, { companyId: "c1", userId: "e1" })).rejects.toThrow("ROLE_EXCEEDS_YOURS")
            expect((await RoleAssignmentService.chosen(prisma, deputy, payroll, { companyId: "c1", userId: "e1" })).roleId).toBe(payroll)
        })

        it("offers in a dropdown exactly what it would accept", async () => {
            const names = async (actor: any) => (await RoleAssignmentService.assignable(prisma, actor, "c1")).map(r => r.name).sort()
            expect(await names(superAdmin)).toEqual(["Admin", "Clients desk", "Deputy Admin", "Employee", "HR Officer", "Team Leader"])
            expect(await names(admin)).toEqual(["Clients desk", "Employee", "HR Officer", "Team Leader"])
            expect(await names(deputy)).toEqual(["Clients desk"])
        })

        it("answers who can do something, and what somebody can do (§6.5)", async () => {
            await prisma.user.update({ where: { id: "e1" }, data: await RoleAssignmentService.chosen(prisma, admin, hr, { companyId: "c1", userId: "e1" }) })
            const who = await AccessReportService.whoCan("c1", "dayoff.approve")
            expect(who.holders.map(h => [h.user.id, h.role.name, h.scope]).sort()).toEqual([
                ["a1", "Admin", "COMPANY"], ["a1b", "Admin", "COMPANY"], ["e1", "HR Officer", "COMPANY"],
            ])
            // At the scope their role holds it.
            expect((await AccessReportService.whoCan("c1", "tasks.review")).holders.find(h => h.user.id === "t1"))
                .toMatchObject({ role: { name: "Team Leader" }, scope: "TEAM" })
            // Only that company's people.
            expect((await AccessReportService.whoCan("c2", "dayoff.approve")).holders.map(h => h.user.id)).not.toContain("e1")
            await expect(AccessReportService.whoCan("c1", "no.such")).rejects.toThrow("UNKNOWN_PERMISSION")

            const what = await AccessReportService.whatCan("e1")
            // builtIn too, so screens name a built-in role in the reader's language.
            expect(what.role).toEqual({ id: hr, name: "HR Officer", builtIn: null, baseRole: "EMPLOYEE" })
            expect(what.grants).toEqual([
                { permission: "dayoff.view", module: expect.any(String), scope: "COMPANY" },
                { permission: "dayoff.approve", module: expect.any(String), scope: "COMPANY" },
            ])
            await prisma.user.update({ where: { id: "e1" }, data: await RoleAssignmentService.builtIn(prisma, "EMPLOYEE", "c1") })
        })

        it("starts a new account on the company's default role, or the built-in Employee", async () => {
            expect(await RoleAssignmentService.defaultFor(prisma, "c1")).toEqual({ role: "EMPLOYEE", roleId: await idOf("c1", "EMPLOYEE") })
            await RoleService.setDefault("c1", hr, sa)
            expect(await RoleAssignmentService.defaultFor(prisma, "c1")).toEqual({ role: "EMPLOYEE", roleId: hr })
            expect((await RoleAssignmentService.assignable(prisma, admin, "c1")).find(r => r.isDefault)?.name).toBe("HR Officer")
            await expect(RoleService.setDefault("c1", deputyAdmin, sa)).rejects.toThrow("DEFAULT_ROLE_ADMIN")
            await expect(RoleService.setDefault("c1", await idOf("c2", "EMPLOYEE"), sa)).rejects.toThrow("ROLE_NOT_FOUND")
            await RoleService.setDefault("c1", null, sa)
            expect((await auditOf("c1")).filter(a => a.action === "SET_DEFAULT_ROLE").map(a => a.details.after)).toEqual([hr, null])
        })
    })
    describe("acting roles (B4, §6.13)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        const admin = { user: { id: "a1", role: "ADMIN", companyId: "c1", grants: builtInGrantsToken("ADMIN") } }
        const inAWeek = () => new Date(Date.now() + 7 * 86400000)
        const row = async (id: string) => (await db.query(`SELECT role, "roleId", "actingUntil", "returnRoleId", "teamLeaderId" FROM "User" WHERE id = $1`, [id])).rows[0]
        const builtIn = async (kind: string) => (await db.query(`SELECT id FROM "Role" WHERE "companyId" = 'c1' AND "builtIn" = $1`, [kind])).rows[0].id
        let cover: string, employee: string, leader: string

        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
            cover = (await RoleService.create({ companyId: "c1", name: "Branch cover", baseRole: "EMPLOYEE", grants: [{ permission: "dayoff.approve", scope: "COMPANY" }] }, sa)).id
            employee = await builtIn("EMPLOYEE")
            leader = await builtIn("TEAM_LEADER")
            await db.query(`INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "roleId", "lastDayOffResetYear", username, "companyId")
                VALUES ('act1', 'act1@x', 'p', 'Act', 'One', 'EMPLOYEE', $1, 2026, 'act1', 'c1'),
                       ('act2', 'act2@x', 'p', 'Act', 'Two', 'EMPLOYEE', $1, 2026, 'act2', 'c1'),
                       ('rep1', 'rep1@x', 'p', 'Rep', 'One', 'EMPLOYEE', $1, 2026, 'rep1', 'c1')`, [employee])
        })

        it("holds the role until the date, then returns them — and says so", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            const until = inAWeek()
            await UserService.update({ id: "act1", roleId: cover, actingUntil: until } as any, admin)
            expect(await row("act1")).toMatchObject({ roleId: cover, returnRoleId: employee })
            // Not yet.
            expect(await RoleAssignmentService.endActing(new Date())).toMatchObject({ returned: 0 })
            expect((await row("act1")).roleId).toBe(cover)
            // The session carries the acting role until the date, and the role
            // returned to from then on, before the nightly job has moved them.
            const acting = await RoleService.forToken("act1", prisma, new Date())
            expect(acting).toMatchObject({ roleId: cover, actingEnded: undefined })
            expect(decodeGrants(acting.grants)).toMatchObject({ "dayoff.approve": "COMPANY" })
            const over = await RoleService.forToken("act1", prisma, new Date(until.getTime() + 1000))
            expect(over).toMatchObject({ roleId: cover, role: "EMPLOYEE", actingEnded: true })
            expect(decodeGrants(over.grants)).toEqual(BUILT_IN_GRANTS.EMPLOYEE)
            // The day comes.
            expect(await RoleAssignmentService.endActing(new Date(until.getTime() + 1000))).toMatchObject({ returned: 1 })
            expect(await row("act1")).toMatchObject({ roleId: employee, actingUntil: null, returnRoleId: null })
            const audit = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'END_ACTING_ROLE' AND "entityId" = 'act1'`)).rows
            expect(audit[0].details).toMatchObject({ from: cover, to: employee })
        })

        it("returns them to their own role, however many covers in between", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            await UserService.update({ id: "act2", roleId: cover, actingUntil: inAWeek() } as any, admin)
            await UserService.update({ id: "act2", roleId: leader, actingUntil: inAWeek() } as any, admin)
            expect(await row("act2")).toMatchObject({ roleId: leader, returnRoleId: employee })
            // A permanent change ends the cover.
            await UserService.update({ id: "act2", roleId: cover } as any, admin)
            expect(await row("act2")).toMatchObject({ roleId: cover, actingUntil: null, returnRoleId: null })
            await UserService.update({ id: "act2", roleId: employee } as any, admin)
        })

        it("takes a return date as the start of that day in the company's calendar", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
            await UserService.update({ id: "act1", roleId: cover, actingUntil: day } as any, admin)
            const until: Date = (await row("act1")).actingUntil
            // Midnight in Cairo, which is the evening before in UTC.
            const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(until)
            expect(cairo).toBe(`${day}, 00:00`)
            await UserService.update({ id: "act1", roleId: employee } as any, admin)
        })

        it("refuses an end in the past, or a date with no role to act in", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            await expect(UserService.update({ id: "act1", roleId: cover, actingUntil: new Date(Date.now() - 1000) } as any, admin)).rejects.toThrow("ACTING_END_IN_PAST")
            await expect(UserService.update({ id: "act1", actingUntil: inAWeek() } as any, admin)).rejects.toThrow("ACTING_NEEDS_ROLE")
        })

        it("holds a return the rules would refuse, and tells the company", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            const until = inAWeek()
            await UserService.update({ id: "act2", roleId: leader, actingUntil: until } as any, admin)
            await UserService.update({ id: "rep1", teamLeaderId: "act2" } as any, admin)
            // Held, the session keeps the acting access too.
            expect(await RoleService.forToken("act2", prisma, new Date(until.getTime() + 1000))).toMatchObject({ roleId: leader, actingEnded: undefined })
            const result = await RoleAssignmentService.endActing(new Date(until.getTime() + 1000))
            expect(result).toMatchObject({ held: 1 })
            expect((await row("act2")).roleId).toBe(leader)
            const told = (await db.query(`SELECT count(*)::int AS n FROM "Notification" WHERE "userId" = 'a1' AND type = 'ROLE_ACTING_HELD'`)).rows[0].n
            expect(told).toBeGreaterThan(0)
            // Once their team is elsewhere, they return.
            await UserService.update({ id: "rep1", teamLeaderId: null } as any, admin)
            expect(await RoleAssignmentService.endActing(new Date(until.getTime() + 1000))).toMatchObject({ returned: 1 })
            expect((await row("act2")).roleId).toBe(employee)
        })

        it("keeps a role somebody will return to from being deleted", async () => {
            const { UserService } = await import("@/lib/services/user.service")
            const spare = (await RoleService.create({ companyId: "c1", name: "Spare", baseRole: "EMPLOYEE", grants: [] }, sa)).id
            await UserService.update({ id: "act1", roleId: spare } as any, admin)
            await UserService.update({ id: "act1", roleId: cover, actingUntil: inAWeek() } as any, admin)
            await expect(RoleService.delete(spare, sa)).rejects.toThrow("ROLE_HELD")
            await UserService.update({ id: "act1", roleId: employee } as any, admin)
        })

        it("refuses in the database an end date with nowhere to return to", () =>
            refused(`UPDATE "User" SET "actingUntil" = now() WHERE id = 'rep1'`))
    })
    describe("copying roles, and offering a template change (B4, §6.7-6.8)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        const names = async (companyId: string) => (await RoleService.listForCompany(companyId)).map(r => r.name).sort()

        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
            await db.query(`INSERT INTO "Company"(id, name, "updatedAt") VALUES ('c7', 'Seven', now()), ('c8', 'Eight', now())`)
            await RoleService.seedBuiltInRoles(prisma as any, "c7")
            await RoleService.seedBuiltInRoles(prisma as any, "c8")
        })

        it("copies a company's roles as independent copies, never over one it has", async () => {
            // With See employees, which See debts needs first (PR 372).
            const template = await RoleTemplateService.create({ name: "Auditor", baseRole: "EMPLOYEE", grants: [{ permission: "debts.view", scope: "COMPANY" }, { permission: "employees.view", scope: "COMPANY" }] }, sa)
            const auditor = await RoleService.create({ companyId: "c7", name: "Auditor", fromTemplateId: template.id }, sa)
            const trainee = await RoleService.create({ companyId: "c7", name: "Trainee", baseRole: "EMPLOYEE", grants: [{ permission: "tasks.view", scope: "TEAM" }] }, sa)
            await RoleService.create({ companyId: "c8", name: "trainee", baseRole: "EMPLOYEE", grants: [] }, sa)
            await RoleService.setDefault("c7", trainee.id, sa)
            const employee7 = (await RoleService.listForCompany("c7")).find(r => r.builtIn === "EMPLOYEE")!
            await RoleService.update({ id: employee7.id, grants: [{ permission: "records.view", scope: "COMPANY" }] }, sa)

            const result = await RoleService.copyFrom("c8", "c7", { includeBuiltIn: true }, sa)
            expect(result).toEqual({ copied: ["Auditor"], skipped: ["Trainee"], builtInsUpdated: ["Employee"], defaultRole: null })
            expect(await names("c8")).toEqual(["Admin", "Auditor", "Employee", "Team Leader", "trainee"])
            const copy = (await RoleService.listForCompany("c8")).find(r => r.name === "Auditor")!
            expect(copy).toMatchObject({ copiedFromTemplateId: template.id, grants: auditor.grants })
            expect((await RoleService.listForCompany("c8")).find(r => r.builtIn === "EMPLOYEE")!.grants).toEqual([{ permission: "records.view", scope: "COMPANY" }])
            // A copy: changing the source changes nothing here.
            await RoleService.update({ id: auditor.id, grants: [] }, sa)
            expect((await RoleService.getById(copy.id)).grants).toEqual(auditor.grants)
            await expect(RoleService.copyFrom("c8", "c8", {}, sa)).rejects.toThrow("SAME_COMPANY")
        })

        it("offers a template change with each role's difference, and applies it only where picked", async () => {
            // With See employees, which See costs needs first (PR 372).
            const cashier = [{ permission: "costs.view", scope: "COMPANY" }, { permission: "employees.view", scope: "COMPANY" }]
            const template = await RoleTemplateService.create({ name: "Cashier", baseRole: "EMPLOYEE", grants: cashier }, sa)
            const in7 = await RoleService.create({ companyId: "c7", name: "Cashier", fromTemplateId: template.id }, sa)
            const in8 = await RoleService.create({ companyId: "c8", name: "Cashier", fromTemplateId: template.id }, sa)
            await RoleTemplateService.update({ id: template.id, grants: [...cashier, { permission: "clients.view", scope: "COMPANY" }] }, sa)

            const offer = await RoleTemplateService.offers(template.id)
            expect(offer.roles.map(r => [r.companyName, r.difference.added])).toEqual([["Eight", ["clients.view"]], ["Seven", ["clients.view"]]])
            await RoleTemplateService.applyTo(template.id, [in7.id], {}, sa)
            expect((await RoleService.getById(in7.id)).grants.map(g => g.permission).sort()).toEqual(["clients.view", "costs.view", "employees.view"])
            expect((await RoleService.getById(in7.id)).version).toBe(in7.version + 1)
            expect((await RoleService.getById(in8.id)).grants.map(g => g.permission).sort()).toEqual(["costs.view", "employees.view"])
            // Only its own copies.
            const other = await RoleService.create({ companyId: "c8", name: "Other", baseRole: "EMPLOYEE", grants: [] }, sa)
            await expect(RoleTemplateService.applyTo(template.id, [other.id], {}, sa)).rejects.toThrow("NOT_FROM_TEMPLATE")
        })
    })
    describe("separation of duties (B4, §6.11)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        const both = [{ permission: "payroll.prepare", scope: "COMPANY" }, { permission: "payroll.approve", scope: "COMPANY" }]

        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
        })

        it("asks before a role holds both sides of a pair, and records the answer", async () => {
            await expect(RoleService.create({ companyId: "c2", name: "Payroll all", baseRole: "EMPLOYEE", grants: both }, sa)).rejects.toThrow("SEPARATION_UNACKNOWLEDGED")
            const role = await RoleService.create({ companyId: "c2", name: "Payroll all", baseRole: "EMPLOYEE", grants: both, acknowledgeConflicts: true }, sa)
            const [audit] = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'CREATE_ROLE' AND "entityId" = $1`, [role.id])).rows
            expect(audit.details.separationOfDuties).toEqual({ pairs: ["prepare_approve_payroll"], acknowledged: true })
            // Held already: editing something else does not ask again…
            await RoleService.update({ id: role.id, grants: [...both, { permission: "records.view", scope: "COMPANY" }] }, sa)
            // …a new pair does.
            // With See employees, which Change salaries needs first (PR 372).
            await expect(RoleService.update({ id: role.id, grants: [...both, { permission: "salary.edit", scope: "COMPANY" }, { permission: "employees.view", scope: "COMPANY" }] }, sa)).rejects.toThrow("SEPARATION_UNACKNOWLEDGED")
        })

        it("asks of templates too", async () => {
            await expect(RoleTemplateService.create({ name: "Payroll all", baseRole: "EMPLOYEE", grants: both }, sa)).rejects.toThrow("SEPARATION_UNACKNOWLEDGED")
            await RoleTemplateService.create({ name: "Payroll all", baseRole: "EMPLOYEE", grants: both, acknowledgeConflicts: true }, sa)
        })
    })
    describe("works with less (PR 373, LATER_CHANGES_PLAN.md §5.1 rule 3)", () => {
        const sa = { user: { id: "sa", role: "SUPER_ADMIN" } }
        // Create tasks, with See locations it needs first (rule 1), and no See clients.
        const tasks = [{ permission: "tasks.create", scope: "COMPANY" }, { permission: "locations.view", scope: "COMPANY" }]
        const missing = [{ permission: "tasks.create", without: "clients.view" }]

        beforeAll(async () => {
            await db.query(`INSERT INTO "SuperAdmin" (id, email, password, "firstName", "lastName", username, "updatedAt")
                VALUES ('sa', 'sa@test', 'x', 'Super', 'Admin', 'sa', now()) ON CONFLICT DO NOTHING`)
        })

        it("asks before a role works with less, and records the answer", async () => {
            await expect(RoleService.create({ companyId: "c2", name: "Task desk", baseRole: "EMPLOYEE", grants: tasks }, sa)).rejects.toThrow("LESS_UNACKNOWLEDGED")
            const role = await RoleService.create({ companyId: "c2", name: "Task desk", baseRole: "EMPLOYEE", grants: tasks, acknowledgeLess: true }, sa)
            const [created] = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'CREATE_ROLE' AND "entityId" = $1`, [role.id])).rows
            expect(created.details.worksWithLess).toEqual({ missing, acknowledged: true })
            // Held already: editing something else does not ask again…
            await RoleService.update({ id: role.id, grants: [...tasks, { permission: "records.view", scope: "COMPANY" }] }, sa)
            // …a new one does, and is recorded on the edit.
            const salaries = [...tasks, { permission: "salary.view", scope: "COMPANY" }]
            await expect(RoleService.update({ id: role.id, grants: salaries }, sa)).rejects.toThrow("LESS_UNACKNOWLEDGED")
            await RoleService.update({ id: role.id, grants: salaries, acknowledgeLess: true }, sa)
            const [edited] = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'UPDATE_ROLE' AND "entityId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [role.id])).rows
            expect(edited.details.worksWithLess).toEqual({ missing: [{ permission: "salary.view", without: "employees.view" }], acknowledged: true })
        })

        it("asks of templates too, and not again when one is applied", async () => {
            await expect(RoleTemplateService.create({ name: "Task desk", baseRole: "EMPLOYEE", grants: tasks }, sa)).rejects.toThrow("LESS_UNACKNOWLEDGED")
            const template = await RoleTemplateService.create({ name: "Task desk", baseRole: "EMPLOYEE", grants: tasks, acknowledgeLess: true }, sa)
            const [audit] = (await db.query(`SELECT details FROM "AuditLog" WHERE action = 'CREATE_ROLE_TEMPLATE' AND "entityId" = $1`, [template.id])).rows
            expect(audit.details.worksWithLess).toEqual({ missing, acknowledged: true })
            // A role copied from it, holding nothing yet, then given the template's.
            const role = await RoleService.create({ companyId: "c2", name: "From the desk", fromTemplateId: template.id, grants: [] }, sa)
            await RoleTemplateService.applyTo(template.id, [role.id], {}, sa)
            expect((await RoleService.getById(role.id)).grants.map(g => g.permission)).toContain("tasks.create")
        })
    })

    describe("permissions given by their migrations", () => {
        it("Delete locations is given to every role and template with Archive and restore locations, once, by its migration (PR 450)", async () => {
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role" WHERE "companyId" = 'c1'`)).rows.map(r => [r.id, r.version]))
            const admins = async (permission: string) => (await db.query(`SELECT count(*)::int AS n FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE r."builtIn" = 'ADMIN' AND g.permission = $1 AND g.scope = 'COMPANY'`, [permission])).rows[0].n
            try {
                // As in production: after the split, which wrote Archive and
                // restore locations where Manage locations was (run again, it
                // finds nothing). The Admin roles holding it then are given
                // Delete locations, the built-in companies' among them.
                await db.query(sql(SPLIT_GRANTED))
                const archiving = await admins("locations.archive")
                expect(archiving).toBeGreaterThanOrEqual(2)
                await db.query(sql(LOCATION_DELETE_GRANTED))
                expect(await admins("locations.delete")).toBe(archiving)
                expect((await db.query(`SELECT g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE r."companyId" = 'c1' AND r."builtIn" = 'ADMIN' AND g.permission = 'locations.delete'`)).rows).toEqual([{ scope: "COMPANY" }])
                await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-archives', 'c1', 'Archives places', 'EMPLOYEE', now()), ('r-edits', 'c1', 'Edits places', 'EMPLOYEE', now())`)
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('r-archives', 'locations.view', 'COMPANY'), ('r-archives', 'locations.archive', 'COMPANY'), ('r-edits', 'locations.view', 'COMPANY'), ('r-edits', 'locations.edit', 'COMPANY')`)
                await db.query(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES
                    ('t-archives', 'Archives places (test)', 'EMPLOYEE', '[{"permission":"locations.view","scope":"COMPANY"},{"permission":"locations.archive","scope":"COMPANY"}]', now()),
                    ('t-edits', 'Edits places (test)', 'EMPLOYEE', '[{"permission":"locations.view","scope":"COMPANY"},{"permission":"locations.edit","scope":"COMPANY"}]', now())`)
                const was = await versions()
                await db.query(sql(LOCATION_DELETE_GRANTED))
                const grants = async (role: string) => (await db.query(`SELECT permission, scope FROM "RoleGrant" WHERE "roleId" = $1 ORDER BY permission`, [role])).rows
                expect(await grants("r-archives")).toContainEqual({ permission: "locations.delete", scope: "COMPANY" })
                expect(await grants("r-edits")).not.toContainEqual(expect.objectContaining({ permission: "locations.delete" }))
                const template = async (id: string) => (await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = $1`, [id])).rows[0].grants
                expect(await template("t-archives")).toContainEqual({ permission: "locations.delete", scope: "COMPANY" })
                expect(await template("t-edits")).not.toContainEqual(expect.objectContaining({ permission: "locations.delete" }))
                // Only the role it changed reloads: the Admin role had it already.
                const now = await versions()
                expect(Object.keys(now).filter(id => now[id] !== was[id])).toEqual(["r-archives"])
                // Run again, it changes nothing.
                await db.query(sql(LOCATION_DELETE_GRANTED))
                expect(await versions()).toEqual(now)
                expect((await template("t-archives")).filter((g: { permission: string }) => g.permission === "locations.delete")).toHaveLength(1)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id IN ('r-archives', 'r-edits')`)
                await db.query(`DELETE FROM "RoleTemplate" WHERE id IN ('t-archives', 't-edits')`)
            }
        })

        it("Rate tasks and Rate obligations are given to every role and template that decides the work, at its scope, once, by their migration (§7.6)", async () => {
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role" WHERE "companyId" = 'c1'`)).rows.map(r => [r.id, r.version]))
            const scopeOf = async (builtIn: string, permission: string) => (await db.query(`SELECT g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE r."companyId" = 'c1' AND r."builtIn" = $1 AND g.permission = $2`, [builtIn, permission])).rows.map(r => r.scope)
            try {
                // After the split, which wrote Approve or reject obligations where Manage obligations was.
                await db.query(sql(SPLIT_GRANTED))
                await db.query(sql(RATE_GRANTED))
                // At the scope each decides it at: the whole company's for the Admin, the team's for the Team Leader.
                expect(await scopeOf("ADMIN", "tasks.rate")).toEqual(await scopeOf("ADMIN", "tasks.review"))
                expect(await scopeOf("ADMIN", "tasks.rate")).toEqual(["COMPANY"])
                expect(await scopeOf("TEAM_LEADER", "tasks.rate")).toEqual(["TEAM"])
                expect(await scopeOf("ADMIN", "obligations.rate")).toEqual(await scopeOf("ADMIN", "obligations.approve"))
                expect(await scopeOf("EMPLOYEE", "tasks.rate")).toEqual([])
                await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-reviews', 'c1', 'Reviews work', 'EMPLOYEE', now()), ('r-sees', 'c1', 'Sees work', 'EMPLOYEE', now())`)
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('r-reviews', 'tasks.view', 'TEAM'), ('r-reviews', 'tasks.review', 'TEAM'), ('r-reviews', 'obligations.view', 'COMPANY'), ('r-reviews', 'obligations.approve', 'COMPANY'), ('r-sees', 'tasks.view', 'COMPANY')`)
                await db.query(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES
                    ('t-reviews', 'Reviews work (test)', 'EMPLOYEE', '[{"permission":"tasks.view","scope":"TEAM"},{"permission":"tasks.review","scope":"TEAM"}]', now()),
                    ('t-sees', 'Sees work (test)', 'EMPLOYEE', '[{"permission":"tasks.view","scope":"COMPANY"}]', now())`)
                const was = await versions()
                await db.query(sql(RATE_GRANTED))
                const grants = async (role: string) => (await db.query(`SELECT permission, scope FROM "RoleGrant" WHERE "roleId" = $1 ORDER BY permission`, [role])).rows
                expect(await grants("r-reviews")).toEqual(expect.arrayContaining([{ permission: "tasks.rate", scope: "TEAM" }, { permission: "obligations.rate", scope: "COMPANY" }]))
                expect(await grants("r-sees")).not.toContainEqual(expect.objectContaining({ permission: "tasks.rate" }))
                const template = async (id: string) => (await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = $1`, [id])).rows[0].grants
                expect(await template("t-reviews")).toContainEqual({ permission: "tasks.rate", scope: "TEAM" })
                expect(await template("t-sees")).not.toContainEqual(expect.objectContaining({ permission: "tasks.rate" }))
                // Only the role it changed reloads: the built-in ones had them already.
                const now = await versions()
                expect(Object.keys(now).filter(id => now[id] !== was[id])).toEqual(["r-reviews"])
                // Run again, it changes nothing.
                await db.query(sql(RATE_GRANTED))
                expect(await versions()).toEqual(now)
                expect((await template("t-reviews")).filter((g: { permission: string }) => g.permission === "tasks.rate")).toHaveLength(1)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id IN ('r-reviews', 'r-sees')`)
                await db.query(`DELETE FROM "RoleTemplate" WHERE id IN ('t-reviews', 't-sees')`)
            }
        })
        it("Move obligations along is given to every role and template that reassigns them, at its scope, once, by its migration (§7.33, 33c-1)", async () => {
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role" WHERE "companyId" = 'c1'`)).rows.map(r => [r.id, r.version]))
            const scopeOf = async (builtIn: string, permission: string) => (await db.query(`SELECT g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE r."companyId" = 'c1' AND r."builtIn" = $1 AND g.permission = $2`, [builtIn, permission])).rows.map(r => r.scope)
            try {
                // After the split, which wrote Reassign obligations where Manage obligations was.
                await db.query(sql(SPLIT_GRANTED))
                await db.query(sql(MOVE_GRANTED))
                // At the scope each reassigns at: the whole company's for the Admin, the team's for the Team Leader.
                expect(await scopeOf("ADMIN", "obligations.move")).toEqual(await scopeOf("ADMIN", "obligations.edit"))
                expect(await scopeOf("ADMIN", "obligations.move")).toEqual(["COMPANY"])
                expect(await scopeOf("TEAM_LEADER", "obligations.move")).toEqual(["TEAM"])
                expect(await scopeOf("EMPLOYEE", "obligations.move")).toEqual([])
                await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-hands', 'c1', 'Hands on obligations', 'EMPLOYEE', now()), ('r-sees-ob', 'c1', 'Sees obligations', 'EMPLOYEE', now())`)
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('r-hands', 'obligations.view', 'COMPANY'), ('r-hands', 'obligations.edit', 'TEAM'), ('r-sees-ob', 'obligations.view', 'COMPANY')`)
                await db.query(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES
                    ('t-hands', 'Hands on obligations (test)', 'EMPLOYEE', '[{"permission":"obligations.view","scope":"COMPANY"},{"permission":"obligations.edit","scope":"TEAM"}]', now()),
                    ('t-sees-ob', 'Sees obligations (test)', 'EMPLOYEE', '[{"permission":"obligations.view","scope":"COMPANY"}]', now())`)
                const was = await versions()
                await db.query(sql(MOVE_GRANTED))
                const grants = async (role: string) => (await db.query(`SELECT permission, scope FROM "RoleGrant" WHERE "roleId" = $1 ORDER BY permission`, [role])).rows
                expect(await grants("r-hands")).toContainEqual({ permission: "obligations.move", scope: "TEAM" })
                expect(await grants("r-sees-ob")).not.toContainEqual(expect.objectContaining({ permission: "obligations.move" }))
                const template = async (id: string) => (await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = $1`, [id])).rows[0].grants
                expect(await template("t-hands")).toContainEqual({ permission: "obligations.move", scope: "TEAM" })
                expect(await template("t-sees-ob")).not.toContainEqual(expect.objectContaining({ permission: "obligations.move" }))
                // Only the role it changed reloads: the built-in ones had it already.
                const now = await versions()
                expect(Object.keys(now).filter(id => now[id] !== was[id])).toEqual(["r-hands"])
                // Run again, it changes nothing.
                await db.query(sql(MOVE_GRANTED))
                expect(await versions()).toEqual(now)
                expect((await template("t-hands")).filter((g: { permission: string }) => g.permission === "obligations.move")).toHaveLength(1)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id IN ('r-hands', 'r-sees-ob')`)
                await db.query(`DELETE FROM "RoleTemplate" WHERE id IN ('t-hands', 't-sees-ob')`)
            }
        })
        it("Pick a client's responsible accountant is given to every role and template that edits clients, at its scope, once, by its migration (§7.43)", async () => {
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role" WHERE "companyId" = 'c1'`)).rows.map(r => [r.id, r.version]))
            const scopeOf = async (builtIn: string, permission: string) => (await db.query(`SELECT g.scope FROM "RoleGrant" g JOIN "Role" r ON r.id = g."roleId" WHERE r."companyId" = 'c1' AND r."builtIn" = $1 AND g.permission = $2`, [builtIn, permission])).rows.map(r => r.scope)
            try {
                // After the split, which wrote Edit clients where Manage clients was.
                await db.query(sql(SPLIT_GRANTED))
                await db.query(sql(ACCOUNTANT_PERMISSION))
                expect(await scopeOf("ADMIN", "clients.pick_accountant")).toEqual(["COMPANY"])
                expect(await scopeOf("TEAM_LEADER", "clients.pick_accountant")).toEqual([])
                expect(await scopeOf("EMPLOYEE", "clients.pick_accountant")).toEqual([])
                await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-edits-cl', 'c1', 'Edits clients', 'EMPLOYEE', now()), ('r-sees-cl', 'c1', 'Sees clients', 'EMPLOYEE', now())`)
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('r-edits-cl', 'clients.view', 'COMPANY'), ('r-edits-cl', 'clients.edit', 'COMPANY'), ('r-sees-cl', 'clients.view', 'COMPANY')`)
                await db.query(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES
                    ('t-edits-cl', 'Edits clients (test)', 'EMPLOYEE', '[{"permission":"clients.view","scope":"COMPANY"},{"permission":"clients.edit","scope":"COMPANY"}]', now()),
                    ('t-sees-cl', 'Sees clients (test)', 'EMPLOYEE', '[{"permission":"clients.view","scope":"COMPANY"}]', now())`)
                const was = await versions()
                await db.query(sql(ACCOUNTANT_PERMISSION))
                const grants = async (role: string) => (await db.query(`SELECT permission, scope FROM "RoleGrant" WHERE "roleId" = $1 ORDER BY permission`, [role])).rows
                expect(await grants("r-edits-cl")).toContainEqual({ permission: "clients.pick_accountant", scope: "COMPANY" })
                expect(await grants("r-sees-cl")).not.toContainEqual(expect.objectContaining({ permission: "clients.pick_accountant" }))
                const template = async (id: string) => (await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = $1`, [id])).rows[0].grants
                expect(await template("t-edits-cl")).toContainEqual({ permission: "clients.pick_accountant", scope: "COMPANY" })
                expect(await template("t-sees-cl")).not.toContainEqual(expect.objectContaining({ permission: "clients.pick_accountant" }))
                // Only the role it changed reloads: the built-in Admin had it already.
                const now = await versions()
                expect(Object.keys(now).filter(id => now[id] !== was[id])).toEqual(["r-edits-cl"])
                // Run again, it changes nothing.
                await db.query(sql(ACCOUNTANT_PERMISSION))
                expect(await versions()).toEqual(now)
                expect((await template("t-edits-cl")).filter((g: { permission: string }) => g.permission === "clients.pick_accountant")).toHaveLength(1)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id IN ('r-edits-cl', 'r-sees-cl')`)
                await db.query(`DELETE FROM "RoleTemplate" WHERE id IN ('t-edits-cl', 't-sees-cl')`)
            }
        })
        it("every role, and template, is given a Home by what kind of person it's for, once, by its migration (§7.74)", async () => {
            const homeOf = (rows: { permission: string; scope: string }[]) => Object.fromEntries(rows.filter(g => g.permission.startsWith("dashboard.")).map(g => [g.permission.slice(10), g.scope]))
            const ofRole = async (id: string) => homeOf((await db.query(`SELECT permission, scope FROM "RoleGrant" WHERE "roleId" = $1`, [id])).rows)
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role"`)).rows.map(r => [r.id, r.version]))
            const roles: [string, string, Record<string, string>][] = [
                ["r-h-lead", "TEAM_LEADER", { "tasks.view": "COMPANY", "tasks.review": "COMPANY", "records.view": "COMPANY", "expenses.approve": "COMPANY" }],
                ["r-h-hr", "EMPLOYEE", { "attendance.view_team": "TEAM", "dayoff.view": "TEAM", "dayoff.approve": "TEAM", "salary.view": "TEAM", "records.view": "COMPANY" }],
                ["r-h-picked", "EMPLOYEE", { "dashboard.punch": "OWN" }],
            ]
            try {
                for (const [id, base, grants] of roles) {
                    await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ($1, 'c1', $1, $2::"UserRole", now())`, [id, base])
                    for (const [permission, scope] of Object.entries(grants)) await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ($1, $2, $3::"PermissionScope")`, [id, permission, scope])
                }
                await db.query(`INSERT INTO "RoleTemplate"(id, name, "baseRole", grants, "updatedAt") VALUES ('t-h', 'Has no Home yet', 'EMPLOYEE', '[{"permission":"records.view","scope":"COMPANY"}]', now())`)
                const was = await versions()
                await db.query(dashboardSections())
                // Decides for the company, so that far; the rest as any Team Leader's.
                expect(await ofRole("r-h-lead")).toEqual({ punch: "OWN", decisions: "COMPANY", overdue: "TEAM", my_week: "OWN", records: "COMPANY", top_performers: "COMPANY", task_status: "TEAM", leave: "OWN", ratings: "OWN", pay: "OWN" })
                // What it decides and sees of others', and its own; not client records, as an Employee's (the owner, 24 December).
                expect(await ofRole("r-h-hr")).toEqual({ punch: "OWN", decisions: "TEAM", overdue: "OWN", my_week: "OWN", attendance: "TEAM", top_performers: "COMPANY", task_status: "OWN", leave: "OWN", ratings: "OWN", pay: "TEAM" })
                // One picked already is left as it is.
                expect(await ofRole("r-h-picked")).toEqual({ punch: "OWN" })
                const template = async () => (await db.query(`SELECT grants FROM "RoleTemplate" WHERE id = 't-h'`)).rows[0].grants
                expect(homeOf(await template())).toEqual({ punch: "OWN", overdue: "OWN", my_week: "OWN", top_performers: "COMPANY", task_status: "OWN", leave: "OWN", ratings: "OWN", pay: "OWN" })
                const now = await versions()
                // Roles other tests here made without a Home get one too, so these alone.
                expect(Object.keys(now).filter(id => id.startsWith("r-h-") && now[id] !== was[id]).sort()).toEqual(["r-h-hr", "r-h-lead"])
                // Run again, it changes nothing.
                const kept = await template()
                await db.query(dashboardSections())
                expect(await versions()).toEqual(now)
                expect(await template()).toEqual(kept)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id LIKE 'r-h-%'`)
                await db.query(`DELETE FROM "RoleTemplate" WHERE id = 't-h'`)
            }
        })
        it("See the portal as the client does is given company-wide to every role that sees portal accounts, once, by its migration (PR 571)", async () => {
            const versions = async () => Object.fromEntries((await db.query(`SELECT id, version FROM "Role"`)).rows.map(r => [r.id, r.version]))
            const holders = async () => (await db.query(`SELECT "roleId", scope FROM "RoleGrant" WHERE permission = 'client_portal.preview' ORDER BY "roleId"`)).rows
            try {
                await db.query(sql(SPLIT_GRANTED))
                await db.query(sql(PORTAL_PREVIEW))
                const { rows: seeing } = await db.query(`SELECT "roleId", 'COMPANY' AS scope FROM "RoleGrant" WHERE permission = 'client_accounts.view' ORDER BY "roleId"`)
                expect(seeing.length).toBeGreaterThan(0)
                expect(await holders()).toEqual(seeing)
                await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-sees-pa', 'c1', 'Sees portal accounts', 'EMPLOYEE', now())`)
                await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) VALUES ('r-sees-pa', 'client_accounts.view', 'COMPANY')`)
                const was = await versions()
                await db.query(sql(PORTAL_PREVIEW))
                expect(await holders()).toContainEqual({ roleId: "r-sees-pa", scope: "COMPANY" })
                // Only the role it changed reloads, and run again it changes nothing.
                const now = await versions()
                expect(Object.keys(now).filter(id => now[id] !== was[id])).toEqual(["r-sees-pa"])
                await db.query(sql(PORTAL_PREVIEW))
                expect(await versions()).toEqual(now)
            } finally {
                await db.query(`DELETE FROM "Role" WHERE id = 'r-sees-pa'`)
            }
        })
    })

    describe("built-in role names in the reader's language", () => {
        it("the preview says which built-in role it is, and a made one is not", async () => {
            const admin = (await db.query(`SELECT id FROM "Role" WHERE "companyId" = 'c1' AND "builtIn" = 'ADMIN'`)).rows[0].id
            expect(await RoleService.previewOf(admin)).toMatchObject({ roleName: "Admin", roleBuiltIn: "ADMIN" })
            await db.query(`INSERT INTO "Role"(id, "companyId", name, "baseRole", "updatedAt") VALUES ('r-label', 'c1', 'Label check', 'EMPLOYEE', now())`)
            expect(await RoleService.previewOf("r-label")).toMatchObject({ roleName: "Label check", roleBuiltIn: null })
        })

        it("\"who can do this?\" says which built-in role, both ways", async () => {
            const who = await AccessReportService.whoCan("c1", "payroll.approve")
            expect(who.holders.find(h => h.user.id === "a1")!.role.builtIn).toBe("ADMIN")
            expect((await AccessReportService.whatCan("a1")).role!.builtIn).toBe("ADMIN")
        })
    })

})
