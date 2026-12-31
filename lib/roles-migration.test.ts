import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { BUILT_IN_GRANTS } from "@/lib/permissions/built-in"
import { isPermission, isRetired } from "@/lib/permissions/catalogue"
import { grantsFromRows } from "@/lib/permissions/grant-rules"

/**
 * The migration that made roles data seeds every company's built-in roles
 * from a list written into its SQL; a later one that gives the built-in roles
 * a new permission adds to that list the same way. Together they must be
 * lib/permissions/built-in.ts exactly — it is what nobody's access changing
 * rests on — so they are read back out of the files and compared, both ways.
 */
const SQL = readFileSync("prisma/migrations/20260927000000_roles/migration.sql", "utf8")
const LATER = [
    // The built-in Admin role's settings.view and settings.edit (ATTENDANCE_PLAN.md §5.2).
    "prisma/migrations/20261006000000_admin_settings/migration.sql",
    // The built-in Admin role's attendance.view_team and attendance.correct (ATTENDANCE_PLAN.md §14).
    "prisma/migrations/20261010000000_attendance_punches/migration.sql",
    // The built-in Admin role's attendance.approve_overtime and attendance.approve_permissions (§6.4, §6.6).
    "prisma/migrations/20261012000000_attendance_requests/migration.sql",
    // The built-in Admin role's attendance.approve_devices (§9.3).
    "prisma/migrations/20261021000000_attendance_check_in_phones/migration.sql",
    // The built-in Admin role's attendance.approve_face (§9.5).
    "prisma/migrations/20261026000000_face_switches/migration.sql",
    // The built-in Admin and Team Leader roles' locations.* (CLIENTS_PLAN.md §2.9).
    "prisma/migrations/20261110000000_locations_granted/migration.sql",
    // The built-in roles' lists.* (CLIENTS_PLAN.md §5.7, §5.10).
    "prisma/migrations/20261116000000_lists_granted/migration.sql",
    // The built-in Admin and Team Leader roles' charges.* (CLIENTS_PLAN.md §6.6, §6.8).
    "prisma/migrations/20261119000000_charges_granted/migration.sql",
    // The built-in Admin and Team Leader roles' cash_advances.* (CLIENTS_PLAN.md §7.7, §7.8).
    "prisma/migrations/20261122000000_cash_advances_granted/migration.sql",
    // The built-in Employee and Team Leader roles' dayoff.request (UI_PLAN.md §2.3, part 2b).
    "prisma/migrations/20261124000000_dayoff_request_granted/migration.sql",
    // The built-in Admin role's attendance.manage_terminals (ATTENDANCE_PLAN.md §17.10, PR 278).
    "prisma/migrations/20261221000000_terminals_granted/migration.sql",
    // The built-in Admin role's attendance.approve_missions (ATTENDANCE_PLAN.md §6.10, PR 284).
    "prisma/migrations/20261225000000_missions_granted/migration.sql",
    // The built-in Admin role's tax.view (CLIENT_PORTAL_PLAN.md §9, §12 step 2c, PR 312).
    "prisma/migrations/20270103000000_tax_view_granted/migration.sql",
    // The built-in Admin role's tax.manage (CLIENT_PORTAL_PLAN.md §9, §12 step 3d, PR 317).
    "prisma/migrations/20270105000000_tax_manage_granted/migration.sql",
    // The built-in Admin role's client_accounts.manage (CLIENT_PORTAL_PLAN.md §9, §12 step 6d, PR 330).
    "prisma/migrations/20270109000000_client_accounts_granted/migration.sql",
    // The built-in Admin role's employees.edit_contract_start (LATER_CHANGES_PLAN.md §7.2, PR 425).
    "prisma/migrations/20270122000000_contract_start_permission/migration.sql",
    // The built-in Admin role's employees.set_owner, with the owners' periods (LATER_CHANGES_PLAN.md §7.3, PR 426).
    "prisma/migrations/20270123000000_owner_periods/migration.sql",
    // The built-in Admin role's salary_advances.approve, with what approving keeps (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452).
    "prisma/migrations/20270203000000_salary_advance_approve/migration.sql",
    // The built-in Admin role's salary_advances.manage, with what managing keeps (LATER_CHANGES_PLAN.md §7.5, step 5a, PR 454).
    "prisma/migrations/20270205000000_salary_advance_manage/migration.sql",
].map(path => readFileSync(path, "utf8"))

// A later one that renames permissions: clients.* became records.*, for the
// old Clients section moving onto each client (CLIENTS_PLAN.md §0.2). The
// names it renames are read out of its SQL too. And another: vendors.*
// became clients.*, in code in 0b and in the rows in 0c (CLIENTS_PLAN.md
// §0.3), whose names are read the same way.
const RENAMING = readFileSync("prisma/migrations/20261104000000_records_on_clients/migration.sql", "utf8")
const CLIENT_NAMES = readFileSync("prisma/migrations/20261107000000_client_names_stored/migration.sql", "utf8")
function renamed(): Record<string, string> {
    const list = RENAMING.match(/WHEN name IN \(([^)]*)\)\s*THEN 'records\.' \|\| substr\(name, length\('clients\.'\) \+ 1\)/)
    if (!list) throw new Error("the rename's list of names wasn't found")
    const clients = CLIENT_NAMES.match(/UPDATE "RoleGrant" SET "permission" = 'clients\.' \|\| substr\("permission", length\('vendors\.'\) \+ 1\)\s*WHERE "permission" IN \(([^)]*)\)/)
    if (!clients) throw new Error("0c's list of names wasn't found")
    return {
        ...Object.fromEntries([...list[1].matchAll(/'clients\.(\w+)'/g)].map(([old, verb]) => [old.slice(1, -1), `records.${verb}`])),
        ...Object.fromEntries([...clients[1].matchAll(/'vendors\.(\w+)'/g)].map(([old, verb]) => [old.slice(1, -1), `clients.${verb}`])),
    }
}

// Later ones giving a permission to every role holding another, the built-in
// ones among them: Answer access reviews, to whoever has Assign roles
// (LATER_CHANGES_PLAN.md §7.15, PR 439), and Delete locations, to whoever has
// Archive and restore locations (§7.21, PR 450). Read out of their SQL too.
const GIVEN_TO_HOLDERS = [
    "20270127000000_access_review_permission",
    "20270202000000_location_delete_permission",
].map(name => {
    const sql = readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
    const given = sql.match(/SELECT g\."roleId", '([a-z_.]+)', '(\w+)'::"PermissionScope"\s+FROM "RoleGrant" g WHERE g\."permission" = '([a-z_.]+)'/)
    if (!given) throw new Error(`${name}'s grant wasn't found`)
    return { permission: given[1], scope: given[2], holding: given[3] }
})

// And those giving one to every role holding another at the scope it holds
// that at: Rate tasks to whoever reviews submitted tasks, Rate obligations to
// whoever approves or rejects them (LATER_CHANGES_PLAN.md §7.6); Move
// obligations along to whoever reassigns them (§7.33, 33c-1); Extend
// obligations' deadlines to whoever moves them along (§7.34, 34a-1); Extend
// tasks' deadlines to whoever edits them (34a-2); Edit obligations to
// whoever may reassign them (§7.32).
const GIVEN_AT_ITS_SCOPE = ["20270209000001_rate_permissions", "20270217000000_obligation_move_permission", "20270220000000_obligation_extend", "20270221000000_task_extend", "20270226000000_obligation_edit_details"].flatMap(name => {
    const sql = readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
    const given = [...sql.matchAll(/SELECT g\."roleId", '([a-z_.]+)', g\."scope"\s+FROM "RoleGrant" g WHERE g\."permission" = '([a-z_.]+)'/g)]
    if (given.length === 0) throw new Error(`${name}'s grants weren't found`)
    return given.map(([, permission, holding]) => ({ permission, holding }))
})

// And Expenses' (LATER_CHANGES_PLAN.md §7.25): Add own expenses to every
// role, Approve expenses to every role holding Pay task costs at its scope,
// and Pay expenses to those holding it for the whole company. Read out of its
// SQL too, so a change there shows here.
const EXPENSES = (() => {
    const sql = readFileSync("prisma/migrations/20270210000001_expense_permissions/migration.sql", "utf8")
    const toEvery = sql.match(/SELECT r\."id", '([a-z_.]+)', '(\w+)' FROM "Role" r/)
    const atItsScope = sql.match(/SELECT g\."roleId", '([a-z_.]+)', g\."scope"\s+FROM "RoleGrant" g WHERE g\."permission" = '([a-z_.]+)'\n/)
    const forCompany = sql.match(/SELECT g\."roleId", '([a-z_.]+)', g\."scope"\s+FROM "RoleGrant" g WHERE g\."permission" = '([a-z_.]+)' AND g\."scope" = 'COMPANY'/)
    if (!toEvery || !atItsScope || !forCompany) throw new Error("the expense grants weren't found")
    return {
        toEvery: { permission: toEvery[1], scope: toEvery[2] },
        atItsScope: { permission: atItsScope[1], holding: atItsScope[2] },
        forCompany: { permission: forCompany[1], holding: forCompany[2] },
    }
})()

const APPRAISAL = (() => {
    const sql = readFileSync("prisma/migrations/20270226000000_employee_appraisal/migration.sql", "utf8")
    const grant = sql.match(/SELECT "roleId", '([a-z_.]+)', max\("scope"\)\s+FROM "RoleGrant"\s+WHERE "permission" IN \(([^)]+)\)/)
    if (!grant) throw new Error("the appraisal grant wasn't found")
    return { permission: grant[1], holders: [...grant[2].matchAll(/'([a-z_.]+)'/g)].map(([, permission]) => permission) }
})()

// And Record and Approve client expenses (LATER_CHANGES_PLAN.md §7.46): Record
// to whoever has Set charges, or Add own expenses with every client to see;
// Approve to whoever has Approve expenses and View charges, both for the
// whole company. Its SQL is checked to name each.
const CLIENT_EXPENSE_PERMISSIONS = (() => {
    const sql = readFileSync("prisma/migrations/20270318000003_client_expense_permissions/migration.sql", "utf8")
    for (const piece of ["'client_expenses.record', 'COMPANY'", "'client_expenses.approve', 'COMPANY'", "'charges.set'", "'expenses.add_own'", "'clients.view'", "'expenses.approve'", "'charges.view'"])
        if (!sql.includes(piece)) throw new Error(`the client expenses grant doesn't name ${piece}`)
    return true
})()

// And Create and Approve task requests (LATER_CHANGES_PLAN.md §7.50): Create
// to every role for its own, Approve to the built-in Admin role only, for the
// whole company. Its SQL is checked to say so.
const TASK_REQUEST_PERMISSIONS = (() => {
    const sql = readFileSync("prisma/migrations/20270321000001_task_request_permissions/migration.sql", "utf8")
    for (const piece of ["'task_requests.create', 'OWN'", "'task_requests.approve', 'COMPANY'", `WHERE r."builtIn" = 'ADMIN'`])
        if (!sql.includes(piece)) throw new Error(`the task request grant doesn't name ${piece}`)
    return true
})()

// And Hold custody, Use and Manage cash accounts (LATER_CHANGES_PLAN.md §7.51):
// Hold custody to every role for its own, the cash account ones to the
// built-in Admin role only, for the whole company. Its SQL is checked to say so.
const CASH_ACCOUNT_PERMISSIONS = (() => {
    const sql = readFileSync("prisma/migrations/20270322000000_cash_account_permissions/migration.sql", "utf8")
    for (const piece of ["'cash_advances.hold', 'OWN'", "('cash_accounts.use'), ('cash_accounts.manage')", "'COMPANY'", `WHERE r."builtIn" = 'ADMIN'`])
        if (!sql.includes(piece)) throw new Error(`the cash account grant doesn't name ${piece}`)
    return true
})()

// And Set up the tax server (TAX_SERVER_PLAN.md), to the built-in Admin role
// only, for the whole company. Its SQL is checked to say so.
const TAX_SERVER_PERMISSION = (() => {
    const sql = readFileSync("prisma/migrations/20270416000001_tax_server_permission/migration.sql", "utf8")
    for (const piece of ["'tax.manage_server', 'COMPANY'", `WHERE r."builtIn" = 'ADMIN'`])
        if (!sql.includes(piece)) throw new Error(`the tax server grant doesn't name ${piece}`)
    return { "tax.manage_server": "COMPANY" }
})()

// And See all clients (CLIENTS_PLAN.md §9.2), to the built-in Admin role only:
// everyone else sees the clients they're on until the owner gives it.
const ALL_CLIENTS_PERMISSION = (() => {
    const sql = readFileSync("prisma/migrations/20270421000000_client_staff/migration.sql", "utf8")
    for (const piece of ["'clients.view_all', 'COMPANY'", `WHERE r."builtIn" = 'ADMIN'`])
        if (!sql.includes(piece)) throw new Error(`the grant of every client doesn't name ${piece}`)
    return { "clients.view_all": "COMPANY" }
})()

// And Pick a client's responsible accountant (§7.43), to every role holding
// Edit clients, at its scope. Its SQL is checked to say so.
const ACCOUNTANT_PERMISSION = (() => {
    const sql = readFileSync("prisma/migrations/20270323000000_client_accountant_permission/migration.sql", "utf8")
    for (const piece of ["'clients.pick_accountant', g.\"scope\"", `WHERE g."permission" = 'clients.edit'`])
        if (!sql.includes(piece)) throw new Error(`the accountant grant doesn't name ${piece}`)
    return true
})()

// And Approve recurring fees (LATER_CHANGES_PLAN.md §7.61), to every role
// holding Approve client expenses for the whole company. Its SQL is checked to say so.
const CLIENT_FEE_PERMISSION = (() => {
    const sql = readFileSync("prisma/migrations/20270401000000_client_fee_schedules/migration.sql", "utf8")
    for (const piece of ["'client_fees.approve', g.\"scope\"", `WHERE g."permission" = 'client_expenses.approve' AND g."scope" = 'COMPANY'`])
        if (!sql.includes(piece)) throw new Error(`the recurring fees grant doesn't name ${piece}`)
    return true
})()

const CLIENT_STATEMENT_PERMISSIONS = (() => {
    const sql = readFileSync("prisma/migrations/20270405000000_client_portal_statements/migration.sql", "utf8")
    expect(sql).toContain("('client_statements.approve'), ('client_statements.delete')")
    expect(sql).toContain(`WHERE role."builtIn" = 'ADMIN'`)
    expect(sql).toContain(`SELECT role."id", permission, 'COMPANY'`)
    return { "client_statements.approve": "COMPANY", "client_statements.delete": "COMPANY" }
})()

/**
 * And what each role's Home shows (LATER_CHANGES_PLAN.md §7.74), by what kind
 * of person it's for. The migration works it out from what a role holds; run
 * whole in lib/roles.db.test.ts, here for the built-in ones, its SQL checked
 * to say so.
 */
function homeSections(role: string): Record<string, string> {
    const sql = readFileSync("prisma/migrations/20270414000000_dashboard_sections/migration.sql", "utf8")
    for (const piece of ["CASE base WHEN 'ADMIN' THEN 'COMPANY' WHEN 'TEAM_LEADER' THEN 'TEAM' ELSE 'OWN' END", "('dashboard.attendance', held ->> 'attendance.view_team')", "held ? 'records.view' AND base <> 'EMPLOYEE'", "coalesce(held ->> 'salary.view', 'OWN')"])
        expect(sql).toContain(piece)
    const wide = role === "ADMIN" ? "COMPANY" : role === "TEAM_LEADER" ? "TEAM" : "OWN"
    return {
        "dashboard.punch": "OWN", "dashboard.my_week": "OWN", "dashboard.overdue": wide, "dashboard.task_status": wide,
        "dashboard.top_performers": role === "TEAM_LEADER" ? "TEAM" : "COMPANY", "dashboard.pay": role === "ADMIN" ? "COMPANY" : "OWN",
        ...(role === "ADMIN" ? { "dashboard.attendance": "COMPANY" } : { "dashboard.leave": "OWN", "dashboard.ratings": "OWN" }),
        ...(role === "EMPLOYEE" ? {} : { "dashboard.decisions": wide, "dashboard.records": "COMPANY" }),
    }
}

function seeded(): Record<string, Record<string, string>> {
    const out: Record<string, Record<string, string>> = {}
    const rename = renamed()
    for (const sql of [SQL, ...LATER]) {
        const block = sql.slice(sql.indexOf('INSERT INTO "RoleGrant"'), sql.indexOf('AS g("builtIn"'))
        for (const [, role, permission, scope] of block.matchAll(/\('(\w+)', '([\w.]+)', '(\w+)'\)/g)) {
            ;(out[role] ??= {})[rename[permission] ?? permission] = scope
        }
    }
    // Held as itself, or as a part the split since wrote (PR 385): Delete
    // locations reads Archive and restore locations, which the split wrote
    // where Manage locations was, as it ran first in production.
    const holds = (grants: Record<string, string>, holding: string) => !!grants[holding] || Object.keys(grants).some(old => (SPLIT_INTO[old] ?? []).includes(holding))
    for (const grants of Object.values(out)) for (const { permission, scope, holding } of GIVEN_TO_HOLDERS) if (holds(grants, holding)) grants[permission] = scope
    // Its scope as held, itself or as the permission a split made it a part of.
    const scopeOf = (grants: Record<string, string>, holding: string) => grants[holding] ?? Object.entries(grants).find(([old]) => (SPLIT_INTO[old] ?? []).includes(holding))?.[1]
    for (const grants of Object.values(out)) for (const { permission, holding } of GIVEN_AT_ITS_SCOPE) {
        const scope = scopeOf(grants, holding)
        if (scope) grants[permission] = scope
    }
    for (const grants of Object.values(out)) {
        grants[EXPENSES.toEvery.permission] = EXPENSES.toEvery.scope
        const scope = scopeOf(grants, EXPENSES.atItsScope.holding)
        if (scope) grants[EXPENSES.atItsScope.permission] = scope
        if (scopeOf(grants, EXPENSES.forCompany.holding) === "COMPANY") grants[EXPENSES.forCompany.permission] = "COMPANY"

        const appraisalScopes = APPRAISAL.holders.map(holding => scopeOf(grants, holding))
        const widest = ["COMPANY", "TEAM", "OWN"].find(scope => appraisalScopes.includes(scope))
        if (widest) grants[APPRAISAL.permission] = widest

        if (CLIENT_EXPENSE_PERMISSIONS && (scopeOf(grants, "charges.set") || (scopeOf(grants, "expenses.add_own") && scopeOf(grants, "clients.view") === "COMPANY")))
            grants["client_expenses.record"] = "COMPANY"
        if (scopeOf(grants, "expenses.approve") === "COMPANY" && scopeOf(grants, "charges.view") === "COMPANY")
            grants["client_expenses.approve"] = "COMPANY"
    }
    for (const [role, grants] of Object.entries(out)) {
        if (!TASK_REQUEST_PERMISSIONS) continue
        grants["task_requests.create"] = "OWN"
        if (role === "ADMIN") grants["task_requests.approve"] = "COMPANY"
    }
    for (const [role, grants] of Object.entries(out)) {
        if (!CASH_ACCOUNT_PERMISSIONS) continue
        grants["cash_advances.hold"] = "OWN"
        if (role === "ADMIN") Object.assign(grants, { "cash_accounts.use": "COMPANY", "cash_accounts.manage": "COMPANY" })
    }
    for (const grants of Object.values(out)) {
        // clients.manage, as seeded, became clients.edit's holders (PR 385).
        const edits = grants["clients.edit"] ?? grants["clients.manage"]
        if (ACCOUNTANT_PERMISSION && edits) grants["clients.pick_accountant"] = edits
        if (CLIENT_FEE_PERMISSION && grants["client_expenses.approve"] === "COMPANY") grants["client_fees.approve"] = "COMPANY"
    }
    Object.assign(out.ADMIN, CLIENT_STATEMENT_PERMISSIONS, TAX_SERVER_PERMISSION, ALL_CLIENTS_PERMISSION)
    for (const [role, grants] of Object.entries(out)) Object.assign(grants, homeSections(role))
    return out
}

/**
 * Built-in grants a new company's roles get, which no migration gives the
 * companies there before them: step 10d, which would have, as PR 330 did for
 * client_accounts.manage, was skipped on 2026-11-20, as none was there
 * (CLIENT_PORTAL_PLAN.md §9, §12).
 */
const GRANTED_LATER = ["client_messages.manage"]

/**
 * What the grant for companies already there wrote in place of each
 * permission split by what it does (PR 385), as its migration lists them:
 * those it seeded were retired since (PR 386).
 */
const SPLIT_INTO = (() => {
    const sql = readFileSync("prisma/migrations/20270118000000_split_permissions_granted/migration.sql", "utf8")
    // Listed twice, for the roles and the templates: each pair once.
    const pairs = [...sql.matchAll(/\('([a-z_.]+)', '([a-z_.]+)'\)/g)]
    const parts: Record<string, string[]> = {}
    for (const [, old, part] of pairs) if (!(parts[old] ??= []).includes(part)) parts[old].push(part)
    return parts
})()

describe("the roles migration seeds the built-in grants", () => {
    it("exactly as lib/permissions/built-in.ts has them", () => {
        const fromSql = seeded()
        for (const role of ["ADMIN", "TEAM_LEADER", "EMPLOYEE"] as const) {
            const now = Object.fromEntries(Object.entries(BUILT_IN_GRANTS[role]).filter(([permission]) => !GRANTED_LATER.includes(permission)))
            // As a later migration rewrote them: clients.manage, which they
            // seeded, and the others split since, as their parts (PR 385).
            const rows = Object.entries(fromSql[role] ?? {}).flatMap(([permission, scope]) => (SPLIT_INTO[permission] ?? [permission]).map(p => ({ permission: p, scope })))
            const documents = readFileSync("prisma/migrations/20270407000000_client_portal_documents/migration.sql", "utf8")
            expect(documents).toContain(`SELECT "roleId", 'records.share', 'COMPANY'`)
            expect(documents).toContain(`WHERE "permission" = 'records.edit'`)
            if (rows.some(row => row.permission === "records.edit")) rows.push({ permission: "records.share", scope: "COMPANY" })
            const preview = readFileSync("prisma/migrations/20270408000000_client_portal_preview/migration.sql", "utf8")
            expect(preview).toContain(`SELECT "roleId", 'client_portal.preview', 'COMPANY'`)
            expect(preview).toContain(`WHERE "permission" = 'client_accounts.view'`)
            if (rows.some(row => row.permission === "client_accounts.view")) rows.push({ permission: "client_portal.preview", scope: "COMPANY" })
            expect(grantsFromRows(rows), role).toEqual(now)
        }
    })

    it("renames each of the old Clients section's four permissions, then the vendors' two", () => {
        expect(renamed()).toEqual({
            "clients.view": "records.view", "clients.contribute": "records.contribute",
            "clients.edit": "records.edit", "clients.delete": "records.delete",
            "vendors.view": "clients.view", "vendors.manage": "clients.manage",
        })
    })

    it("names only permissions that exist, or were split and retired since (PR 386)", () => {
        const unknown = Object.values(seeded()).flatMap(g => Object.keys(g)).filter(p => !isPermission(p) && !isRetired(p))
        expect(unknown).toEqual([])
    })

    it("creates the three built-in roles and nothing based on the Super Admin", () => {
        expect(SQL).toContain("('Admin', 'ADMIN')")
        expect(SQL).toContain("('Team Leader', 'TEAM_LEADER')")
        expect(SQL).toContain("('Employee', 'EMPLOYEE')")
        expect(SQL).toContain(`CHECK ("baseRole" <> 'SUPER_ADMIN')`)
    })
})
