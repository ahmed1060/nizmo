import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "./audit-codes"
import { describeEntry } from "./audit-details"
import {
    ACTION_NEEDS, CLIENT_ACTIONS, COMPANY_ACTS, COMPANY_ITEMS, KIND_NEEDS, PLATFORM_ACTIONS, PLATFORM_ITEMS, SETTING_NEEDS,
    byClient, keptName, namesItem, personOf, seesDetails, seesItem, shownEntry, type Named, type Reader, type StoredEntry,
} from "./company-audit"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import type { Permission } from "./permissions/catalogue"
import { encodeGrants, type Grants } from "./permissions/grants"
import { ar } from "./translations/ar"
import { en } from "./translations/en"

/**
 * What a company's own people read of its audit log (ROLES_PLAN.md §3.2,
 * audit-view): whose role has it from the start, which entries are never a
 * company's, and what an entry says to whom.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
/** No tab of the company's settings, and nothing of it to set up, unless said. */
const reader = (grants: Grants, settings: Partial<Reader["settings"]> = {}): Reader =>
    ({ id: "r1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "audit.view": "COMPANY", ...grants }), has: () => true, settings: { tabs: [], terminals: false, taxServer: false, appraisals: false, ...settings } })
const company = (...permissions: Permission[]) => reader(Object.fromEntries(permissions.map(p => [p, "COMPANY"])) as Grants)
/** The built-in Admin, once the Super Admin gives it the log, in a company shown all its settings. */
const ADMIN = reader(BUILT_IN_GRANTS.ADMIN, { tabs: ["general", "branding", "payroll", "attendance", "tasks", "obligations", "client_portal", "notifications"], terminals: true, taxServer: true, appraisals: true })
const entry = (e: Partial<StoredEntry>): StoredEntry => ({ id: "a1", action: "UPDATE_TASK", entityType: "TASK", entityId: id(1), userId: id(9), superAdminId: null, details: null, before: null, after: null, ...e })
const NAMES: Record<string, Named> = {
    [id(1)]: { kind: "task", name: "VAT return" }, [id(2)]: { kind: "person", name: "Laila Ahmed" }, [id(3)]: { kind: "client", name: "Horizon Trading" }, [id(4)]: { kind: "nizmo", name: "[NIZMO]" },
}
const says = (actor: Reader, e: Partial<StoredEntry>, itemName: string | null = null) => shownEntry(actor, entry(e), one => NAMES[one] ?? null, itemName)

describe("who holds it from the start", () => {
    it("is nobody: no built-in role, the Admin's among them, and no migration gives it", () => {
        for (const [role, grants] of Object.entries(BUILT_IN_GRANTS)) expect(Object.keys(grants), role).not.toContain("audit.view")
        const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter(d => d.isDirectory())
        expect(migrations.length).toBeGreaterThan(50)
        for (const { name } of migrations) expect(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8").includes("audit.view"), name).toBe(false)
    })
})

describe("which entries are a company's", () => {
    it("has a rule for every kind of item: shown to whoever may open it, or Nizmo's own", () => {
        expect([...COMPANY_ITEMS, ...PLATFORM_ITEMS].sort()).toEqual([...AUDIT_ENTITY_TYPES].sort())
        expect(COMPANY_ITEMS.filter(item => (PLATFORM_ITEMS as readonly string[]).includes(item))).toEqual([])
    })

    it("never Nizmo's own: its system and errors, packages, payments, trials and templates", () => {
        for (const item of ["SYSTEM", "SUPER_ADMIN", "PACKAGE", "COMPANY_PAYMENT", "ROLE_TEMPLATE", "POLICY_TEMPLATE"]) expect(PLATFORM_ITEMS, item).toContain(item)
        for (const action of ["SYSTEM_API_ERROR", "ASSIGN_COMPANY_PACKAGE", "EXTEND_COMPANY_TRIAL", "START_ROLE_PREVIEW"]) expect(PLATFORM_ACTIONS, action).toContain(action)
        // One that reaches here all the same says nothing.
        expect(seesItem(ADMIN, { entityType: "SYSTEM", details: null })).toBe(false)
        expect(seesItem(ADMIN, { entityType: "constructor", details: null })).toBe(false)
    })

    it("names only acts the code knows", () => {
        for (const action of [...Object.keys(ACTION_NEEDS), ...Object.keys(COMPANY_ACTS), ...PLATFORM_ACTIONS, ...CLIENT_ACTIONS]) expect(AUDIT_ACTIONS, action).toContain(action)
    })
})

describe("what an entry says, and to whom", () => {
    it("is all said to an Admin given the log, pay among it", () => {
        for (const item of COMPANY_ITEMS) expect(seesItem(ADMIN, { entityType: item, details: null }), item).toBe(true)
        for (const action of Object.keys(ACTION_NEEDS)) expect(seesDetails(ADMIN, { action, entityType: "USER", details: null }), action).toBe(true)
        // But for the roles themselves, on a tab no company's people are shown.
        for (const action of Object.keys(COMPANY_ACTS)) expect(seesDetails(ADMIN, { action, entityType: "COMPANY", details: null }), action).toBe(!["COPY_ROLES", "SET_DEFAULT_ROLE"].includes(action))
        expect(says(ADMIN, { entityType: "SALARY", action: "ADD_DEDUCTION", details: { amount: 350 } })).toMatchObject({ hidden: false, details: { amount: 350 } })
    })

    it("is hidden where they may not open what it's about, and there still for who did it, to whom and when", () => {
        const pay = entry({ entityType: "SALARY", action: "ADD_DEDUCTION", entityId: id(2), details: { targetUserId: id(2), amount: 350, reason: "Late" } })
        const noPay = company("employees.view")
        expect(shownEntry(noPay, pay, () => null, null)).toEqual({ hidden: true })
        expect(namesItem(noPay, pay)).toBe(true)
        // A task's title is the task's: not said to whoever may not open it.
        expect(namesItem(noPay, entry({}))).toBe(false)
        expect(namesItem(company("tasks.view"), entry({}))).toBe(true)
        // Nothing kept, nothing hidden.
        expect(says(noPay, { entityType: "TASK", details: { companyId: id(8) } })).toEqual({ hidden: false, details: null, before: null, after: null })
    })

    it("asks for the whole company: a team's reader isn't shown the company's", () => {
        expect(seesItem(reader({ "tasks.view": "TEAM" }), entry({}))).toBe(false)
        expect(says(reader({ "employees.view": "COMPANY", "salary.view": "TEAM" }), { entityType: "USER", action: "UPDATE_USER", details: { salary: { old: 1, new: 2 } } })).toMatchObject({ details: { salary: "[REDACTED]" } })
    })

    it("hides pay alone in an entry whose rest they may see", () => {
        const edited = { entityType: "USER", action: "UPDATE_USER", details: { salary: { old: 9000, new: 10000 }, email: { old: null, new: "l@d.test" } } }
        const shown = says(company("employees.view"), edited)
        expect(shown).toMatchObject({ hidden: false, details: { salary: "[REDACTED]", email: { old: null, new: "l@d.test" } } })
        expect(JSON.stringify(shown)).not.toMatch(/9000|10000/)
        const t = (key: string) => ar[key as keyof typeof ar] as string
        expect(describeEntry(shown as { details: unknown }, { t, locale: "ar" } as never)[0]).toEqual({ label: ar.audit_field_salary, value: ar.audit_value_redacted })
        // A contract's end says what was settled the same way.
        expect(says(company("employees.view", "employees.edit"), { entityType: "USER", action: "END_CONTRACT", details: { lastWorkingDay: "2026-12-31", payable: "5000.00" } })).toMatchObject({ details: { lastWorkingDay: "2026-12-31", payable: "[REDACTED]" } })
    })

    it("asks for more where an act says more than its item does", () => {
        const people = company("employees.view")
        const on = (action: string, entityType = "USER") => ({ action, entityType, details: { amount: "2000" } })
        expect(seesDetails(people, on("GIVE_CASH_ADVANCE"))).toBe(false)
        expect(seesDetails(company("employees.view", "cash_advances.view"), on("GIVE_CASH_ADVANCE"))).toBe(true)
        expect(seesDetails(company("tasks.view"), on("APPLY_TASK_PENALTY", "TASK"))).toBe(false)
        expect(seesDetails(company("clients.view_all"), on("UPDATE_TAX_POSITION", "VENDOR"))).toBe(false)
        // A client's person's password, and an employee's.
        expect(seesDetails(company("clients.view_all"), on("PASSWORD_RESET", "VENDOR"))).toBe(false)
        expect(seesDetails(people, on("PASSWORD_RESET"))).toBe(true)
        // Rolled back, it says no more than it did.
        expect(seesDetails(people, { action: "ROLL_BACK", entityType: "USER", details: { rolledBack: "GIVE_CASH_ADVANCE", amount: "2000" } })).toBe(false)
        // More time asked for is the obligation's where it's on one.
        expect(seesItem(company("tasks.extend"), { entityType: "DEADLINE_REQUEST", details: { obligationId: id(5) } })).toBe(false)
        expect(seesItem(company("obligations.extend"), { entityType: "DEADLINE_REQUEST", details: { obligationId: id(5) } })).toBe(true)
    })

    it("hides the name of what else it says where they may not open that, by its ID or as typed", () => {
        // Codex on PR 669: a record's renewal says the task it was done in.
        const renewed = { entityType: "NOTE", action: "RENEW_NOTE", details: { files: 1, taskId: id(1), clientId: id(3) } }
        expect(says(company("clients.view_all", "records.view"), renewed)).toMatchObject({ details: { files: 1, taskTitle: "[REDACTED]", clientName: "Horizon Trading" } })
        expect(says(company("clients.view_all", "records.view", "tasks.view"), renewed)).toMatchObject({ details: { taskTitle: "VAT return" } })
        expect(says(company("tasks.view"), { details: { clientId: { old: null, new: id(3) }, assigneeIds: [id(2)] } })).toMatchObject({ details: { clientName: { old: null, new: "[REDACTED]" }, assignees: ["Laila Ahmed"] } })
        // Wherever an ID is, whatever its field is called.
        expect(says(company("employees.view"), { entityType: "USER", action: "REASSIGN_TEAM", details: { from: id(1), to: id(2) } })).toMatchObject({ details: { from: "[REDACTED]", to: "Laila Ahmed" } })
        const typed = { entityType: "MISSION_REQUEST", action: "REQUEST_ATTENDANCE_MISSION", details: { taskTitle: "VAT return", reason: "Visit" } }
        expect(says(company("attendance.approve_missions"), typed)).toMatchObject({ details: { taskTitle: "[REDACTED]", reason: "Visit" } })
        expect(says(company("task_requests.approve"), { entityType: "TASK_REQUEST", action: "CREATE_TASK_REQUEST", after: { title: "Audit", clientName: "Horizon Trading", clientId: id(3) } })).toMatchObject({ after: { title: "Audit", clientName: "[REDACTED]" } })
        for (const kind of ["task", "obligation", "client", "section", "account", "location"] as const) expect(KIND_NEEDS[kind], kind).not.toBe("everyone")
    })

    it("asks for what opens every one of a kind, not some of them", () => {
        // Codex on PR 669: whoever only records client expenses sees their own alone (clientExpenseScope).
        const cost = { entityType: "CLIENT_EXPENSE", action: "CREATE_CLIENT_EXPENSE", details: { amount: "750.00", fee: "50.00" } }
        expect(says(company("clients.view_all", "client_expenses.record"), cost)).toEqual({ hidden: true })
        expect(says(company("clients.view_all", "client_expenses.approve"), cost)).toMatchObject({ details: { amount: "750.00" } })
        // A request's reason is for whoever decides it, as on the Requests page.
        for (const [entityType, needs] of [["PERMISSION_REQUEST", "attendance.approve_permissions"], ["MISSION_REQUEST", "attendance.approve_missions"], ["OVERTIME_APPROVAL", "attendance.approve_overtime"], ["MISSING_PUNCH_REQUEST", "attendance.correct"]] as const) {
            expect(seesItem(company("attendance.view_team"), { entityType, details: null }), entityType).toBe(false)
            expect(seesItem(company(needs), { entityType, details: null }), entityType).toBe(true)
        }
        // Codex on PR 669: a salary advance asked for is for whoever approves them; one paid back is on the person's pay.
        const advance = (action: string) => ({ entityType: "SALARY_ADVANCE", action, details: { amount: "2000.00", overDebts: true, reason: "No" } })
        for (const action of ["REQUEST_SALARY_ADVANCE", "WITHDRAW_SALARY_ADVANCE", "REJECT_SALARY_ADVANCE"]) {
            expect(says(company("salary.view"), advance(action)), action).toEqual({ hidden: true })
            expect(says(company("salary_advances.approve"), advance(action)), action).toMatchObject({ details: { amount: "2000.00", overDebts: true } })
        }
        expect(says(company("salary.view"), advance("APPROVE_SALARY_ADVANCE"))).toMatchObject({ details: { amount: "2000.00", overDebts: "[REDACTED]" } })
        expect(says(company("salary_advances.approve"), advance("SETTLE_SALARY_ADVANCE"))).toEqual({ hidden: true })
        // A task's cost paid back isn't an expense of its own, by what the entry says or its row does.
        const paid = { entityType: "EXPENSE", action: "PAY_EXPENSE", details: { forUserId: id(2), amount: "80.00", way: "CASH" } }
        expect(says(company("expenses.approve"), paid)).toMatchObject({ details: { amount: "80.00" } })
        for (const cost of [{ ...paid, taskCost: true }, { ...paid, details: { ...paid.details, taskId: id(1) } }, { ...paid, details: { ...paid.details, costId: id(6) } }]) {
            expect(says(company("expenses.approve", "expenses.pay", "tasks.view"), cost)).toEqual({ hidden: true })
            expect(says(company("tasks.pay"), cost)).toMatchObject({ details: { amount: "80.00" } })
        }
        // Rating others' work isn't seeing every colleague's points on one's own.
        const rated = { action: "RATE_TASK", details: { ratings: [{ userId: id(2), points: 4 }] } }
        expect(says(company("tasks.view", "tasks.rate", "employees.view_appraisal"), rated)).toEqual({ hidden: true })
        expect(says(reader({ "tasks.view": "COMPANY" }, { appraisals: true }), rated)).toMatchObject({ details: { ratings: [{ person: "Laila Ahmed", points: 4 }] } })
        // What a role allows is the Super Admin's, whoever may give it to a person.
        const role = { entityType: "ROLE", action: "UPDATE_ROLE", details: { before: { name: "Auditor", grants: [{ permission: "salary.view", scope: "COMPANY" }] }, after: { name: "Senior auditor", grants: [] }, holders: 2, worksWithLess: { missing: [] } } }
        const shown = says(ADMIN, role)
        expect(shown).toMatchObject({ details: { before: { name: "Auditor", grants: "[REDACTED]" }, after: { name: "Senior auditor", grants: "[REDACTED]" }, holders: 2, worksWithLess: "[REDACTED]" } })
        expect(JSON.stringify(shown)).not.toContain("salary.view")
        // How much of a client's tax position went with it, and a person's own number.
        expect(says(company("clients.view_all"), { entityType: "VENDOR", action: "ARCHIVE_VENDOR", details: { records: 3, claims: 7, people: 2 } })).toMatchObject({ details: { records: 3, claims: "[REDACTED]", people: "[REDACTED]" } })
        expect(says(company("employees.view"), { entityType: "USER", action: "CREATE_USER", details: { email: "l@d.test", whatsappNumber: { old: null, new: "0100" } } })).toMatchObject({ details: { email: "l@d.test", whatsappNumber: "[REDACTED]" } })
        // The points of someone's appraisal, on a task they may open.
        expect(says(company("tasks.view"), { action: "REVIEW_TASK", details: { newStatus: "APPROVED", pointsChange: 5 } })).toMatchObject({ details: { newStatus: "APPROVED", pointsChange: "[REDACTED]" } })
    })

    it("says the company's settings to whoever is shown the tab they're on, whatever their permissions", () => {
        // Codex on PR 669: the Super Admin keeps a tab from the company's people.
        const all = BUILT_IN_GRANTS.ADMIN
        const recovery = { entityType: "COMPANY", action: "UPDATE_COMPANY", details: { debtRecoveryPercent: { old: 25, new: 40 } } }
        expect(says(reader(all), recovery)).toEqual({ hidden: true })
        expect(says(reader(all, { tabs: ["general"] }), recovery)).toEqual({ hidden: true })
        expect(says(reader(all, { tabs: ["payroll"] }), recovery)).toMatchObject({ details: { debtRecoveryPercent: { old: 25, new: 40 } } })
        // Of several, only theirs, and nothing of the rest.
        const both = says(reader(all, { tabs: ["general"] }), { ...recovery, details: { ...recovery.details, receiptsAsked: { old: false, new: true }, usernameCode: { old: "A", new: "B" } } })
        expect(both).toEqual({ hidden: false, details: { receiptsAsked: { old: false, new: true } }, before: null, after: null })
        // Its name is on every page.
        expect(says(reader({}), { ...recovery, details: { name: { old: "Delta", new: "Delta Co" } } })).toMatchObject({ details: { name: { new: "Delta Co" } } })
        // Undone, it says no more.
        const undone = { ...recovery, action: "ROLL_BACK", details: { rolledBack: "UPDATE_COMPANY", reason: "Typed wrong" }, before: { debtRecoveryPercent: 40 }, after: { debtRecoveryPercent: 25 } }
        expect(says(reader(all, { tabs: ["general"] }), undone)).toEqual({ hidden: true })
        expect(says(reader(all, { tabs: ["payroll"] }), undone)).toMatchObject({ details: { rolledBack: "UPDATE_COMPANY", reason: "Typed wrong" }, after: { debtRecoveryPercent: 25 } })
        // The Attendance tab's places and rules, and what's set up beside it.
        for (const entityType of ["WORK_LOCATION", "ATTENDANCE_CALENDAR", "ATTENDANCE_POLICY"]) {
            expect(says(reader(all, { tabs: ["general"] }), { entityType, action: "CREATE_WORK_LOCATION", details: { latitude: 30.1, officeIpRanges: ["10.0.0.0/8"] } }), entityType).toEqual({ hidden: true })
            expect(namesItem(reader(all, { tabs: ["general"] }), entry({ entityType })), entityType).toBe(false)
            expect(seesItem(reader(all, { tabs: ["attendance"] }), { entityType, details: null }), entityType).toBe(true)
        }
        for (const entityType of ["ATTENDANCE_AGENT", "ATTENDANCE_DEVICE", "TAX_SERVER"]) expect(seesItem(reader(all), { entityType, details: null }), entityType).toBe(false)
        // An act on the company with no rule here yet is hidden.
        expect(says(ADMIN, { entityType: "COMPANY", action: "SOMETHING_NEW", details: { amount: 5 } })).toEqual({ hidden: true })
    })

    it("says what's a client's only to whoever sees every client, as the log is of them all", () => {
        // Seeing the clients they're on isn't seeing them all (client-visibility.ts, PR 661).
        const theirOwn = company("clients.view", "records.view", "locations.view", "tax.view", "client_accounts.view", "charges.view", "client_expenses.approve", "client_fees.approve", "tasks.view", "client_portal.preview")
        const everyOne = { ...theirOwn, grants: company("clients.view_all", "clients.view", "records.view", "locations.view", "tax.view", "client_accounts.view", "charges.view", "client_expenses.approve", "client_fees.approve", "tasks.view", "client_portal.preview").grants }
        for (const entityType of ["VENDOR", "CLIENT", "SECTION", "NOTE", "LOCATION", "CLIENT_EXPENSE", "CLIENT_FEE", "CLIENT_STATEMENT"]) {
            expect(seesItem(theirOwn, { entityType, details: null }), entityType).toBe(false)
            expect(namesItem(theirOwn, { entityType, details: null }), entityType).toBe(false)
            expect(seesItem(everyOne, { entityType, details: null }), entityType).toBe(true)
        }
        for (const action of ["SET_SERVICE_FEE", "COLLECT_CHARGES"]) {
            expect(seesDetails(theirOwn, { action, entityType: "TASK", details: null }), action).toBe(false)
            expect(seesDetails(everyOne, { action, entityType: "TASK", details: null }), action).toBe(true)
        }
        expect(says(theirOwn, { details: { clientId: id(3), days: 2 } })).toMatchObject({ details: { clientName: "[REDACTED]", days: 2 } })
        // Who works on a client is on its page, beside its accountant.
        expect(says(everyOne, { entityType: "VENDOR", action: "ADD_CLIENT_STAFF", details: { name: "Horizon Trading", people: ["Laila Ahmed"] } }, "Horizon Trading")).toMatchObject({ details: { people: ["Laila Ahmed"] } })
    })

    it("says which leave an absence became, and what was carried over, to whoever sees leave", () => {
        const became = { entityType: "ATTENDANCE_DAY_DECISION", action: "DECIDE_ATTENDANCE_DAY", details: { subject: "ABSENCE", outcome: "LEAVE", type: "CASUAL", daysToDeduct: 1, deductionType: "BALANCE" } }
        expect(says(company("attendance.view_team"), became)).toMatchObject({ details: { outcome: "LEAVE", type: "[REDACTED]", daysToDeduct: "[REDACTED]", deductionType: "[REDACTED]" } })
        expect(says(company("attendance.view_team", "dayoff.view"), became)).toMatchObject({ details: { type: "CASUAL", daysToDeduct: 1 } })
        const carried = { entityType: "USER", action: "CARRY_DAY_OFF_CREDIT", details: { oldYear: 2026, newYear: 2027, days: 4 } }
        expect(says(company("employees.view"), carried)).toEqual({ hidden: true })
        expect(says(company("employees.view", "dayoff.view"), carried)).toMatchObject({ details: { days: 4 } })
    })

    it("says nothing of a module the company's package no longer has", () => {
        const noPayroll: Reader = { ...ADMIN, has: module => module !== "PAYROLL" }
        expect(seesItem(ADMIN, { entityType: "PAYROLL", details: null })).toBe(true)
        expect(seesItem(noPayroll, { entityType: "PAYROLL", details: null })).toBe(false)
        expect(seesItem(noPayroll, { entityType: "TASK", details: null })).toBe(true)
    })

    it("has a rule for every act the code writes on a company, but Nizmo's own", () => {
        const files = readdirSync("lib", { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts")).map(f => readFileSync(`lib/${f}`, "utf8"))
        const written = new Set(files.flatMap(text => [...text.matchAll(/AuditLogService\.log\(([^,;]*),\s*["']COMPANY["'],/g)].flatMap(m => {
            // Named by a constant of its file, or as it is.
            const said = /^\w+$/.test(m[1]) ? text.match(new RegExp(`const ${m[1]} = (["'][A-Z_]+["'])`))?.[1] ?? "" : m[1]
            return [...said.matchAll(/["']([A-Z_]+)["']/g)].map(a => a[1])
        })))
        expect([...written]).toContain("REVIEW_REFUSED_CHECK_INS")
        expect(written.size).toBeGreaterThan(5)
        const known = [...Object.keys(COMPANY_ACTS), ...PLATFORM_ACTIONS, "ROLL_BACK"]
        expect([...written].filter(action => !known.includes(action))).toEqual([])
        // And every setting its people may be shown.
        for (const setting of ["debtRecoveryPercent", "taskRatingOptional", "taxBellAutomatic", "taxClaimsSource"]) expect(SETTING_NEEDS, setting).toHaveProperty(setting)
    })

    it("names who and what it's about, and leaves out every ID, address and technical field", () => {
        const shown = says(ADMIN, {
            action: "UPDATE_TASK",
            details: {
                companyId: id(8), assigneeIds: { old: [id(2)], new: [id(2), id(7)] }, clientId: id(3), itemId: id(6), requestId: "x", ip: "1.2.3.4", stack: "Error", route: "/api",
                newPassword: "[REDACTED]", ratings: [{ userId: id(2), points: 5 }], days: 3,
            },
        })
        expect(shown).toMatchObject({ details: { assignees: { old: ["Laila Ahmed"], new: ["Laila Ahmed", "[GONE]"] }, clientName: "Horizon Trading", ratings: [{ person: "Laila Ahmed", points: 5 }], days: 3 } })
        expect(Object.keys((shown as { details: object }).details).sort()).toEqual(["assignees", "clientName", "days", "ratings"])
        expect(JSON.stringify(shown)).not.toContain("00000000-")
        // A team's leaders are kept under names that don't say they're IDs.
        expect(says(ADMIN, { entityType: "USER", action: "REASSIGN_TEAM", details: { from: id(2), to: null, affected: [id(2)] } })).toMatchObject({ details: { from: "Laila Ahmed", to: null, affected: ["Laila Ahmed"] } })
        expect(says(ADMIN, { details: { memberCosts: { [id(2)]: 50 }, days: 1 } })).toMatchObject({ details: { days: 1 } })
    })

    it("says Nizmo's own people as Nizmo, never by name, wherever they're kept", () => {
        const shown = says(ADMIN, { action: "DELETE_TASK_ITEM", before: { purpose: "Stamp", createdBy: "Super Admin", createdById: id(4), authorName: "Super Admin" } })
        expect(shown).toMatchObject({ before: { purpose: "Stamp", createdBy: "[NIZMO]" } })
        expect(JSON.stringify(shown)).not.toContain("Super Admin")
        const t = (key: string) => en[key as keyof typeof en] as string
        expect(describeEntry({ details: { createdBy: "[NIZMO]", clientName: "[GONE]" } }, { t, locale: "en" } as never).map(l => l.value)).toEqual([en.audit_by_nizmo, en.audit_value_gone])
    })

    it("says a sign-in as who and when, with nothing hidden", () => {
        for (const reader of [ADMIN, company()]) expect(says(reader, { entityType: "USER", action: "LOGIN", details: { email: "a@b.test", role: "EMPLOYEE", company: "Delta" } })).toEqual({ hidden: false, details: null, before: null, after: null })
        expect(says(ADMIN, { entityType: "USER", action: "LOGIN_FAILURE", details: { email: "a@b.test", reason: "INVALID_PASSWORD", ip: "1.2.3.4" } })).toMatchObject({ details: { reason: "INVALID_PASSWORD" } })
    })

    it("doesn't say the item's own name twice, but does a name that changed", () => {
        expect(says(ADMIN, { action: "DELETE_TASK", before: { title: "VAT return", status: "PENDING" } }, "VAT return")).toMatchObject({ before: { status: "PENDING" } })
        expect((says(ADMIN, { action: "DELETE_TASK", before: { title: "VAT return", status: "PENDING" } }, "VAT return") as { before: object }).before).not.toHaveProperty("title")
        expect(says(ADMIN, { action: "APPROVE_EXPENSE", entityType: "EXPENSE", details: { forUserId: id(2), amount: "10" } }, "Laila Ahmed")).toMatchObject({ details: { amount: "10" } })
        expect(says(ADMIN, { before: { title: "VAT return" }, after: { title: "VAT return, December" } }, "VAT return, December")).toMatchObject({ before: { title: "VAT return" }, after: { title: "VAT return, December" } })
    })
})

describe("whose an entry is", () => {
    it("reads the person from what it kept, then its row, then whoever asked for themselves", () => {
        expect(personOf(entry({ entityType: "USER", entityId: id(2) }), new Map())).toBe(id(2))
        expect(personOf(entry({ entityType: "EXPENSE", details: { forUserId: id(2) } }), new Map())).toBe(id(2))
        expect(personOf(entry({ entityType: "DAY_OFF_REQUEST", action: "APPROVE_DAY_OFF_REQUEST" }), new Map([[id(1), id(2)]]))).toBe(id(2))
        expect(personOf(entry({ entityType: "MISSION_REQUEST", action: "REQUEST_ATTENDANCE_MISSION" }), new Map())).toBe(id(9))
        // Decided by someone else, whose name isn't its.
        expect(personOf(entry({ entityType: "MISSION_REQUEST", action: "APPROVE_ATTENDANCE_MISSION" }), new Map())).toBeNull()
        expect(personOf(entry({}), new Map())).toBeNull()
    })

    it("reads the name kept of what's gone", () => {
        expect(keptName(entry({ before: { title: "Renew the licence" } }))).toBe("Renew the licence")
        expect(keptName(entry({ entityType: "LIST_ENTRY", details: { name: { old: "Stamps", new: "Stamp duty" } } }))).toBe("Stamp duty")
        expect(keptName(entry({ entityType: "MISSION_REQUEST", details: { taskTitle: "Visit" } }))).toBeNull()
    })

    it("knows an act of a client's own person from the system's", () => {
        const none = { userId: null, superAdminId: null }
        expect(byClient(entry({ ...none, entityType: "VENDOR", action: "CLIENT_SIGN_IN" }))).toBe(true)
        expect(byClient(entry({ ...none, entityType: "VENDOR", action: "UPDATE_TAX_POSITION" }))).toBe(false)
        expect(byClient(entry({ entityType: "VENDOR", action: "PASSWORD_RESET" }))).toBe(false)
    })
})
