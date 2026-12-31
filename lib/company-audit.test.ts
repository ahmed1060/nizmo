import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "./audit-codes"
import { describeEntry } from "./audit-details"
import {
    ACTION_NEEDS, CLIENT_ACTIONS, COMPANY_ITEMS, PLATFORM_ACTIONS, PLATFORM_ITEMS, byClient, keptName, namesItem, personOf, seesDetails, seesItem, shownEntry,
    type StoredEntry,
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
const reader = (grants: Grants) => ({ id: "r1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "audit.view": "COMPANY", ...grants }) })
const company = (...permissions: Permission[]) => reader(Object.fromEntries(permissions.map(p => [p, "COMPANY"])) as Grants)
/** The built-in Admin, once the Super Admin gives it the log. */
const ADMIN = reader(BUILT_IN_GRANTS.ADMIN)
const entry = (e: Partial<StoredEntry>): StoredEntry => ({ id: "a1", action: "UPDATE_TASK", entityType: "TASK", entityId: id(1), userId: id(9), superAdminId: null, details: null, before: null, after: null, ...e })
const NAMES: Record<string, string> = { [id(1)]: "VAT return", [id(2)]: "Laila Ahmed", [id(3)]: "Horizon Trading", [id(4)]: "[NIZMO]" }
const says = (actor: ReturnType<typeof reader>, e: Partial<StoredEntry>, itemName: string | null = null) => shownEntry(actor, entry(e), one => NAMES[one] ?? null, itemName)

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
        for (const action of [...Object.keys(ACTION_NEEDS), ...PLATFORM_ACTIONS, ...CLIENT_ACTIONS]) expect(AUDIT_ACTIONS, action).toContain(action)
    })
})

describe("what an entry says, and to whom", () => {
    it("is all said to an Admin given the log, pay among it", () => {
        for (const item of COMPANY_ITEMS) expect(seesItem(ADMIN, { entityType: item, details: null }), item).toBe(true)
        for (const action of Object.keys(ACTION_NEEDS)) expect(seesDetails(ADMIN, { action, entityType: "USER", details: null }), action).toBe(true)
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
        const edited = { entityType: "USER", action: "UPDATE_USER", details: { salary: { old: 9000, new: 10000 }, whatsappNumber: { old: null, new: "0100" } } }
        const shown = says(company("employees.view"), edited)
        expect(shown).toMatchObject({ hidden: false, details: { salary: "[REDACTED]", whatsappNumber: { old: null, new: "0100" } } })
        expect(JSON.stringify(shown)).not.toMatch(/9000|10000/)
        const t = (key: string) => ar[key as keyof typeof ar] as string
        expect(describeEntry(shown as { details: unknown }, { t, locale: "ar" } as never)[0]).toEqual({ label: ar.audit_field_salary, value: ar.audit_value_redacted })
        // A contract's end says what was settled the same way.
        expect(says(company("employees.view"), { entityType: "USER", action: "END_CONTRACT", details: { lastWorkingDay: "2026-12-31", payable: "5000.00" } })).toMatchObject({ details: { lastWorkingDay: "2026-12-31", payable: "[REDACTED]" } })
    })

    it("asks for more where an act says more than its item does", () => {
        const people = company("employees.view")
        const on = (action: string, entityType = "USER") => ({ action, entityType, details: { amount: "2000" } })
        expect(seesDetails(people, on("GIVE_CASH_ADVANCE"))).toBe(false)
        expect(seesDetails(company("employees.view", "cash_advances.view"), on("GIVE_CASH_ADVANCE"))).toBe(true)
        expect(seesDetails(company("tasks.view"), on("APPLY_TASK_PENALTY", "TASK"))).toBe(false)
        expect(seesDetails(company("clients.view"), on("UPDATE_TAX_POSITION", "VENDOR"))).toBe(false)
        // A client's person's password, and an employee's.
        expect(seesDetails(company("clients.view"), on("PASSWORD_RESET", "VENDOR"))).toBe(false)
        expect(seesDetails(people, on("PASSWORD_RESET"))).toBe(true)
        // Rolled back, it says no more than it did.
        expect(seesDetails(people, { action: "ROLL_BACK", entityType: "USER", details: { rolledBack: "GIVE_CASH_ADVANCE", amount: "2000" } })).toBe(false)
        // More time asked for is the obligation's where it's on one.
        expect(seesItem(company("tasks.view"), { entityType: "DEADLINE_REQUEST", details: { obligationId: id(5) } })).toBe(false)
        expect(seesItem(company("obligations.view"), { entityType: "DEADLINE_REQUEST", details: { obligationId: id(5) } })).toBe(true)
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
