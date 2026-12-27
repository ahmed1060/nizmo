import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { state, prismaMock, withBody, url, as } from "./permissions/employee-access.harness"
import { encodeGrants } from "./permissions/grants"
import { stepUpConfirmed } from "./permissions/test-actors"
import { maySetField, maySettings, visibleSettingsTabs, ELIGIBLE_SETTINGS_TABS } from "./company-settings-access"
import { COMPANY_SETTINGS_TABS, settingsTab } from "./company-settings-tabs"
import { updateCompanySchema } from "./validations/company.schema"
import { BUILT_IN_GRANTS } from "./permissions/built-in"
import { isReserved } from "./permissions/catalogue"

vi.setConfig({ testTimeout: 60_000 })

/**
 * A company's own people seeing its settings (ATTENDANCE_PLAN.md §5.2): the
 * Super Admin's switch, the tabs they tick, and the person's settings.view or
 * settings.edit, all asked on the server. The actors are the harness's: "admin"
 * is company c1's Admin, "admin2" company c2's.
 */

vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ remove: async () => ({}) }) } } }))
const audited: any[] = []
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (...args: any[]) => { audited.push(args) }, logSystemError: async () => "ref", friendlyErrorMessage: () => "error" } }))

const C1 = {
    id: "c1", name: "One", isBanned: false,
    autoVerifyLocation: false, deviceNoticesOn: false, cashAdvancesAllowed: false, cashAdvancesOn: true, cashAdvancesForPurposes: false, costNamesFromListOnly: false, confirmHighRisk: true, ratingDetailsShown: true, receiptsAsked: false, receiptFrom: 0, logoUrl: "https://example.test/logo.png", reimbursementMethods: [],
    terminalsSetupByCompany: false, employeeAppraisal: false, appraisalTopForEveryone: false, companyReportsOn: false,
    payrollDay: 25, payslipsVisible: false, timezone: "Africa/Cairo", debtRecoveryPercent: 100,
    // Paid in the month after, its payroll closing on the month's last day (LATER_CHANGES_PLAN.md §7.10, PR 430).
    paydayLastDay: false, paydayNextMonth: true, paydayMove: "BEFORE", payrollCloseDay: null,
    moduleLabels: null, moduleIcons: null,
    adminSettingsEnabled: true, adminSettingsTabs: ["general", "payroll"],
    // Grandfathered: every module, Attendance included.
    package: null as null | { hasCompanyManagement: boolean; hasHR: boolean; hasAttendanceTerminals?: boolean; hasAttendanceMobile?: boolean },
}
let company: typeof C1
/** What the company's people hold in cash advances (CLIENTS_PLAN.md §7.6). */
let held = 0
/** The cost names on its saved list, not archived (CLIENTS_PLAN.md §6.9). */
let costNames = 3

beforeEach(() => {
    company = { ...C1, adminSettingsTabs: [...C1.adminSettingsTabs] }
    audited.length = 0
    held = 0
    costNames = 3
    prismaMock.cashAdvanceEntry.groupBy = async () => held ? [{ _sum: { amount: held } }] : []
    prismaMock.listEntry.count = async ({ where }: any) => (where.companyId === "c1" && where.kind === "COST_NAME" && where.archivedAt === null ? costNames : 0)
    prismaMock.company.findUnique = async ({ where }: any) => where.id === "c1" ? { ...company } : null
    prismaMock.company.update = async ({ data }: any) => { state.written.push({ ...data }); company = { ...company, ...data }; return company }
})

const exposure = () => ({ id: company.id, adminSettingsEnabled: company.adminSettingsEnabled, adminSettingsTabs: company.adminSettingsTabs, package: company.package })
const settings = () => import("@/app/api/company-settings/route")
const get = async (query = "") => (await settings()).GET(new Request(url(`/api/company-settings${query}`)))
const put = async (body: unknown) => (await settings()).PUT(withBody("PUT", "/api/company-settings", body))

/** Somebody in c1 on a role holding just these. */
function onRole(grants: Record<string, string>) {
    state.session = { user: stepUpConfirmed({ id: "hr", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants as any) }) }
    state.written = []
}

describe("who sees which tabs", () => {
    it("the Super Admin: every tab of every company", () => {
        // But the client portal's, which a company with no package hasn't (CLIENT_PORTAL_PLAN.md §2, PR 349).
        expect(visibleSettingsTabs({ id: "sa", role: "SUPER_ADMIN" }, exposure())).toEqual(COMPANY_SETTINGS_TABS.map(t => t.key).filter(k => k !== "client_portal" && k !== "notifications"))
        company.package = { hasCompanyManagement: true, hasHR: true, hasAttendanceMobile: true, hasClientPortal: true } as typeof company.package
        expect(visibleSettingsTabs({ id: "sa", role: "SUPER_ADMIN" }, exposure())).toEqual(COMPANY_SETTINGS_TABS.map(t => t.key))
    })

    it("the company's Admin: the tabs ticked, once the switch is on", () => {
        const admin = { id: "admin", role: "ADMIN", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general", "payroll"])
        company.adminSettingsEnabled = false
        expect(visibleSettingsTabs(admin, exposure())).toEqual([])
    })

    it("never a tab that may not be shown, even if one were stored", () => {
        company.adminSettingsTabs = ["general", "roles", "modules", "access"]
        const admin = { id: "admin", role: "ADMIN", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general"])
        // Attendance joined the shown-able tabs with the attendance calendar.
        expect(ELIGIBLE_SETTINGS_TABS).toEqual(["general", "branding", "payroll", "attendance", "tasks", "obligations"])
    })

    it("nobody without settings.view, nor anyone from another company", () => {
        expect(visibleSettingsTabs({ id: "emp", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.EMPLOYEE) }, exposure())).toEqual([])
        expect(visibleSettingsTabs({ id: "admin2", role: "ADMIN", companyId: "c2", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }, exposure())).toEqual([])
    })

    it("saves need settings.edit, and some fields stay the Super Admin's", () => {
        const viewer = { id: "hr", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "settings.view": "COMPANY" }) }
        expect(maySettings(viewer, exposure(), "general", "view")).toBe(true)
        expect(maySettings(viewer, exposure(), "general", "edit")).toBe(false)
        expect(maySetField(viewer, "payroll", "payrollDay")).toBe(true)
        expect(maySetField(viewer, "payroll", "debtRecoveryPercent")).toBe(false)
        expect(maySetField({ id: "sa", role: "SUPER_ADMIN" }, "payroll", "debtRecoveryPercent")).toBe(true)
        expect(maySetField(viewer, "general", "payrollDay")).toBe(false)
    })

    it("the built-in Admin role holds both permissions, which are offered in the matrix now", () => {
        expect(BUILT_IN_GRANTS.ADMIN["settings.view"]).toBe("COMPANY")
        expect(BUILT_IN_GRANTS.ADMIN["settings.edit"]).toBe("COMPANY")
        expect(isReserved("settings.view")).toBe(false)
        expect(isReserved("settings.edit")).toBe(false)
    })
})

describe("a tab that belongs to a module", () => {
    const admin = { id: "admin", role: "ADMIN", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }
    const sa = { id: "sa", role: "SUPER_ADMIN" }

    it("exists for a company holding the module, grandfathered ones included", () => {
        company.adminSettingsTabs = ["general", "attendance"]
        expect(visibleSettingsTabs(sa, exposure())).toContain("attendance")
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general", "attendance"])
        company.package = { hasCompanyManagement: false, hasHR: true, hasAttendanceMobile: true }
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general", "attendance"])
    })

    it("does not exist for a company without it, for anybody, even when ticked", () => {
        company.adminSettingsTabs = ["general", "attendance"]
        company.package = { hasCompanyManagement: true, hasHR: true }
        expect(visibleSettingsTabs(sa, exposure())).not.toContain("attendance")
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general"])
        expect(maySettings(admin, exposure(), "attendance", "view")).toBe(false)
        expect(maySettings(sa, exposure(), "attendance", "edit")).toBe(false)
    })
})

describe("the Client portal tab (CLIENT_PORTAL_PLAN.md §7.1, PR 349)", () => {
    const PORTAL = { hasCompanyManagement: true, hasHR: true, hasClientPortal: true } as typeof C1.package
    const admin = { id: "admin", role: "ADMIN", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }
    const holder = { id: "acc", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "client_messages.manage": "COMPANY" } as any) }
    const sa = { id: "sa", role: "SUPER_ADMIN" }

    it("comes after Roles, in the client portal's module, for whoever holds client_messages.manage, never one the Super Admin ticks, with only their own switch as a field", () => {
        const keys = COMPANY_SETTINGS_TABS.map(t => t.key) as string[]
        expect(keys.indexOf("client_portal")).toBe(keys.indexOf("roles") + 1)
        expect(settingsTab("client_portal")).toEqual({
            key: "client_portal", labelKey: "settings_tab_client_portal", adminEligible: false, module: "TAX_POSITION",
            // And Set up the tax server, where the Super Admin lets the company (TAX_SERVER_PLAN.md).
            permissions: [{ permission: "client_messages.manage" }, { permission: "tax.manage_server", where: "taxServerSetupByCompany" }],
            fields: ["taxServerSetupByCompany"], superAdminOnly: ["taxServerSetupByCompany"],
        })
        expect(ELIGIBLE_SETTINGS_TABS).not.toContain("client_portal")
        // The only tab a permission opens.
        expect(COMPANY_SETTINGS_TABS.filter(t => "permissions" in t).map(t => t.key)).toEqual(["client_portal"])
    })

    it("shows to whoever holds the permission where the package has the client portal, whatever the switch and the ticks say", () => {
        company.package = PORTAL
        expect(visibleSettingsTabs(holder, exposure())).toEqual(["client_portal"])
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general", "payroll", "client_portal", "notifications"])
        company.adminSettingsEnabled = false
        expect(visibleSettingsTabs(holder, exposure())).toEqual(["client_portal"])
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["client_portal", "notifications"])
        expect(maySettings(holder, exposure(), "client_portal", "view")).toBe(true)
    })

    it("not without the permission, nor in another company, nor where the package hasn't the client portal", () => {
        company.package = PORTAL
        const viewer = { id: "hr", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants({ "settings.view": "COMPANY" }) }
        expect(visibleSettingsTabs(viewer, exposure())).toEqual(["general", "payroll"])
        expect(visibleSettingsTabs({ id: "emp", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(BUILT_IN_GRANTS.EMPLOYEE) }, exposure())).toEqual([])
        expect(visibleSettingsTabs({ ...holder, companyId: "c2" }, exposure())).toEqual([])
        expect(visibleSettingsTabs({ id: "admin2", role: "ADMIN", companyId: "c2", grants: encodeGrants(BUILT_IN_GRANTS.ADMIN) }, exposure())).toEqual([])
        company.package = { hasCompanyManagement: true, hasHR: true } as typeof C1.package
        expect(visibleSettingsTabs(holder, exposure())).toEqual([])
        expect(visibleSettingsTabs(admin, exposure())).toEqual(["general", "payroll"])
        // No package, no client portal (§2).
        company.package = null
        expect(visibleSettingsTabs(holder, exposure())).toEqual([])
        expect(maySettings(holder, exposure(), "client_portal", "view")).toBe(false)
    })

    it("the Notifications tab beside it is the Admins' own, whatever the switch says and whatever they hold, and nobody else's", () => {
        company.package = PORTAL
        const keys = COMPANY_SETTINGS_TABS.map(t => t.key) as string[]
        expect(keys.indexOf("notifications")).toBe(keys.indexOf("client_portal") + 1)
        expect(ELIGIBLE_SETTINGS_TABS).not.toContain("notifications")
        company.adminSettingsEnabled = false
        const bare = { id: "a2", role: "ADMIN", companyId: "c1", grants: encodeGrants({}) }
        expect(visibleSettingsTabs(bare, exposure())).toEqual(["notifications"])
        expect(visibleSettingsTabs({ ...bare, companyId: "c2" }, exposure())).toEqual([])
        expect(visibleSettingsTabs({ ...bare, role: "EMPLOYEE" }, exposure())).toEqual([])
        expect(visibleSettingsTabs(sa, exposure())).toContain("notifications")
        // Nothing is saved through /api/company-settings from it.
        expect(settingsTab("notifications")?.fields).toEqual([])
        company.package = { hasCompanyManagement: true, hasHR: true } as typeof C1.package
        expect(visibleSettingsTabs(bare, exposure())).toEqual([])
        expect(visibleSettingsTabs(sa, exposure())).not.toContain("notifications")
    })

    it("the Super Admin sees it on every company whose package has the client portal", () => {
        company.package = PORTAL
        expect(visibleSettingsTabs(sa, exposure())).toContain("client_portal")
        company.package = { hasCompanyManagement: true, hasHR: true } as typeof C1.package
        expect(visibleSettingsTabs(sa, exposure())).not.toContain("client_portal")
    })

    it("the settings API answers its holder with it alone, and nothing of the other tabs' values", async () => {
        company.package = PORTAL
        company.adminSettingsEnabled = false
        onRole({ "client_messages.manage": "COMPANY" })
        const res = await get()
        expect(res.status).toBe(200)
        const body = await res.json()
        expect(body.data.tabs).toEqual(["client_portal"])
        expect(body.data.company).toEqual({ id: "c1", name: "One" })
        expect(body.data.canEdit).toBe(false)
    })

    it("saves nothing through the settings API, which has no field of it", async () => {
        company.package = PORTAL
        onRole({ "client_messages.manage": "COMPANY", "settings.edit": "COMPANY", "settings.view": "COMPANY" })
        const res = await put({ tab: "client_portal", autoVerifyLocation: true })
        expect(res.status).toBe(400)
        expect(state.written).toEqual([])
    })

    it("opens the menu's Company settings for its holder", async () => {
        company.package = PORTAL
        company.adminSettingsEnabled = false
        onRole({ "client_messages.manage": "COMPANY" })
        const visible = async () => (await (await import("@/app/api/company-settings/visible/route")).GET(new Request(url("/api/company-settings/visible")))).json()
        expect((await visible()).data.visible).toBe(true)
        company.package = null
        expect((await visible()).data.visible).toBe(false)
    })
})

describe("the company settings API", () => {
    it("shows the company's Admin only its shown tabs and their values", async () => {
        as("admin")
        const res = await get()
        expect(res.status).toBe(200)
        const { data } = await res.json()
        expect(data.tabs).toEqual(["general", "payroll"])
        expect(data.canEdit).toBe(true)
        expect(Object.keys(data.company).sort()).toEqual([
            "autoVerifyLocation", "cashAdvancesAllowed", "cashAdvancesForHeld", "cashAdvancesForPurposes", "cashAdvancesHeld", "cashAdvancesOn", "companyReportsOn", "confirmHighRisk", "confirmHighRiskForAll", "costNamesFromListOnly",
            "costNamesOffered", "costNamesSaved", "debtRecoveryPercent", "deviceNoticesOffered", "deviceNoticesOn", "employeeAppraisal", "id", "mayShareAppraisal", "name", "paydayLastDay", "paydayMove", "paydayNextMonth", "payrollCloseDay", "payrollDay", "payslipsVisible", "ratingDetailsShown", "receiptFrom", "receiptsAsked", "reimbursementMethods", "reimbursementPayrollAvailable", "timezone",
        ])
    })

    it("only lets an owner or Super Admin enable sharing, with appraisal on", async () => {
        as("admin")
        expect((await put({ tab: "general", employeeAppraisal: true })).status).toBe(200)
        expect((await get()).status).toBe(200)
        expect((await put({ tab: "general", appraisalTopForEveryone: true })).status).toBe(403)
        const hidden = (await (await get()).json()).data.company
        expect(hidden).toMatchObject({ employeeAppraisal: true, mayShareAppraisal: false })
        expect(hidden).not.toHaveProperty("appraisalTopForEveryone")

        as("superAdmin")
        expect((await put({ companyId: "c1", tab: "general", appraisalTopForEveryone: true })).status).toBe(200)
        expect((await (await get("?companyId=c1")).json()).data.company).toMatchObject({
            employeeAppraisal: true, mayShareAppraisal: true, appraisalTopForEveryone: true,
        })
        expect((await put({ companyId: "c1", tab: "general", employeeAppraisal: false, appraisalTopForEveryone: true })).status).toBe(400)
    })

    it("reloads the saved appraisal switches on the Super Admin company settings page", async () => {
        as("superAdmin")
        const { GET } = await import("@/app/api/companies/route")
        const find = prismaMock.company.findUnique
        prismaMock.company.findUnique = async (args: any) => {
            const row = await find(args)
            return row && args.select
                ? Object.fromEntries(Object.entries(row).filter(([key]) => args.select[key]))
                : row
        }
        const companyId = "c1"
        const shown = async () => {
            const res = await GET(new Request(url(`/api/companies?id=${companyId}`)))
            expect(res.status).toBe(200)
            return (await res.json()).data
        }
        expect(await shown()).toMatchObject({
            employeeAppraisal: false, appraisalTopForEveryone: false, mayShareAppraisal: true,
        })
        expect((await put({ companyId, tab: "general", employeeAppraisal: true, appraisalTopForEveryone: true })).status).toBe(200)
        expect(await shown()).toMatchObject({
            employeeAppraisal: true, appraisalTopForEveryone: true, mayShareAppraisal: true,
        })
        expect((await put({ companyId, tab: "general", employeeAppraisal: false })).status).toBe(200)
        expect(await shown()).toMatchObject({ employeeAppraisal: false })
    })

    it("turns the company reports on, says so again on each page, and keeps it in the audit log (§7.73)", async () => {
        as("admin")
        expect((await put({ tab: "general", companyReportsOn: true })).status).toBe(200)
        expect((await (await get()).json()).data.company.companyReportsOn).toBe(true)
        expect(JSON.stringify(audited.at(-1))).toContain('"companyReportsOn":{"old":false,"new":true}')
        expect((await put({ tab: "general", companyReportsOn: "yes" })).status).toBe(400)
    })

    it("answers nothing while the switch is off, or to someone without settings.view", async () => {
        as("employee")
        expect((await get()).status).toBe(403)
        company.adminSettingsEnabled = false
        as("admin")
        expect((await get()).status).toBe(403)
    })

    it("reads one's own company only: a company id in the query is ignored", async () => {
        as("otherAdmin")
        expect((await get("?companyId=c1")).status).toBe(404)
    })

    it("saves a shown tab's fields, audited with the person's name", async () => {
        as("admin")
        const res = await put({ tab: "payroll", payrollDay: 20, payslipsVisible: true })
        expect(res.status).toBe(200)
        expect(state.written).toEqual([{ payrollDay: 20, payslipsVisible: true }])
        expect(audited).toHaveLength(1)
        expect(audited[0][0]).toBe("UPDATE_COMPANY")
        expect(audited[0][3]).toMatchObject({ userId: "admin", details: { payrollDay: { old: 25, new: 20 }, payslipsVisible: { old: false, new: true } } })
        expect(audited[0][3].superAdminId).toBeUndefined()
    })

    it("refuses a payday that doesn't come after payroll closes, under payday's field, and writes nothing (PR 430)", async () => {
        as("admin")
        const res = await put({ tab: "payroll", paydayNextMonth: false, payrollDay: 20 })
        expect(res.status).toBe(400)
        const body = await res.json()
        expect(body.details).toMatchObject({ code: "PAYDAY_BEFORE_CLOSE", closeDay: null })
        expect(body.details.payrollDay._errors[0]).toContain("Payday has to come after payroll closes")
        expect(state.written).toEqual([])
        // Closing on the 19th, the 20th comes after it.
        expect((await put({ tab: "payroll", paydayNextMonth: false, payrollDay: 20, payrollCloseDay: 19 })).status).toBe(200)
    })

    it("refuses a hidden tab, a field of another tab, and a field only the Super Admin sets", async () => {
        as("admin")
        expect((await put({ tab: "branding" })).status).toBe(403)
        expect((await put({ tab: "modules", moduleLabels: {} })).status).toBe(403)
        expect((await put({ tab: "general", payrollDay: 20 })).status).toBe(400)
        expect((await put({ tab: "payroll", debtRecoveryPercent: 0 })).status).toBe(403)
        expect(state.written).toEqual([])
    })

    it("refuses saving to someone who may only look", async () => {
        onRole({ "settings.view": "COMPANY" })
        expect((await get()).status).toBe(200)
        expect((await put({ tab: "general", autoVerifyLocation: true })).status).toBe(403)
        expect(state.written).toEqual([])
    })

    it("lets a custom role holding settings.edit save, not just the Admin", async () => {
        onRole({ "settings.edit": "COMPANY", "settings.view": "COMPANY" })
        expect((await put({ tab: "general", autoVerifyLocation: true })).status).toBe(200)
        expect(state.written).toEqual([{ autoVerifyLocation: true }])
    })

    it("lets the Admin switch cash advances off and on, and only the Super Admin allow them (CLIENTS_PLAN.md §7.6)", async () => {
        as("admin")
        expect((await put({ tab: "general", cashAdvancesAllowed: true })).status).toBe(403)
        expect((await put({ tab: "general", cashAdvancesOn: false })).status).toBe(200)
        expect(state.written).toEqual([{ cashAdvancesOn: false }])
        as("superAdmin")
        expect((await put({ companyId: "c1", tab: "general", cashAdvancesAllowed: true, cashAdvancesOn: true })).status).toBe(200)
        expect(state.written).toEqual([{ cashAdvancesAllowed: true, cashAdvancesOn: true }])
    })

    it("lets only the Super Admin let the company set up its own fingerprint terminals, audited (ATTENDANCE_PLAN.md §17.10, PR 277)", async () => {
        company.adminSettingsTabs = ["general", "attendance"]
        as("admin")
        expect((await put({ tab: "attendance", terminalsSetupByCompany: true })).status).toBe(403)
        expect(state.written).toEqual([])
        // Its own people don't see the switch, nor whether terminals are offered.
        expect(Object.keys((await (await get()).json()).data.company)).not.toContain("terminalsOffered")
        as("superAdmin")
        expect((await put({ companyId: "c1", tab: "attendance", terminalsSetupByCompany: true })).status).toBe(200)
        expect(state.written).toEqual([{ terminalsSetupByCompany: true }])
        expect(audited.at(-1)[3]).toMatchObject({ details: { terminalsSetupByCompany: { old: false, new: true } } })
        const { data } = await (await get("?companyId=c1")).json()
        expect(data.company).toMatchObject({ terminalsSetupByCompany: true, terminalsOffered: true })
        // A company without the Terminals add-on has nothing to set up.
        company.package = { hasCompanyManagement: false, hasHR: true, hasAttendanceMobile: true }
        expect((await (await get("?companyId=c1")).json()).data.company.terminalsOffered).toBe(false)
    })

    it("tells the Super Admin's own settings page the switch, and whether there are terminals to set up (PR 277)", async () => {
        // That page reads the company from /api/companies?id=, not from here.
        const { GET } = await import("@/app/api/companies/route")
        as("superAdmin")
        company.terminalsSetupByCompany = true
        let { data } = await (await GET(new Request(url("/api/companies?id=c1")))).json()
        expect(data).toMatchObject({ terminalsSetupByCompany: true, terminalsOffered: true })
        company.package = { hasCompanyManagement: false, hasHR: true, hasAttendanceMobile: true }
        ;({ data } = await (await GET(new Request(url("/api/companies?id=c1")))).json())
        expect(data.terminalsOffered).toBe(false)
    })

    it("tells the Super Admin's own settings page about custody for a task or a client, and how much is held for one (Codex on PR 523)", async () => {
        const { GET } = await import("@/app/api/companies/route")
        as("superAdmin")
        company.cashAdvancesForPurposes = true
        held = 40
        const { data } = await (await GET(new Request(url("/api/companies?id=c1")))).json()
        expect(data).toMatchObject({ cashAdvancesForPurposes: true, cashAdvancesForHeld: 40 })
    })

    it("keeps cash advances on while anyone holds advance money, and says how much", async () => {
        held = 250
        as("admin")
        const res = await put({ tab: "general", cashAdvancesOn: false })
        expect(res.status).toBe(409)
        expect((await res.json()).code).toBe("CASH_ADVANCES_HELD")
        expect((await (await get()).json()).data.company.cashAdvancesHeld).toBe(250)
        as("superAdmin")
        expect((await put({ companyId: "c1", tab: "general", cashAdvancesAllowed: false })).status).toBe(409)
        const { PUT } = await import("@/app/api/companies/route")
        expect((await PUT(withBody("PUT", "/api/companies", { id: "c1", cashAdvancesOn: false }))).status).toBe(409)
        expect(state.written).toEqual([])
    })

    it("lets the Admin keep cost names to the saved list, once it has one, and switch it off again (CLIENTS_PLAN.md §6.9)", async () => {
        as("admin")
        const shown = async () => (await (await get()).json()).data.company
        expect(await shown()).toMatchObject({ costNamesFromListOnly: false, costNamesSaved: 3, costNamesOffered: true })
        // With no names on the list, nobody could add a cost.
        costNames = 0
        const none = await put({ tab: "general", costNamesFromListOnly: true })
        expect(none.status).toBe(409)
        expect((await none.json()).code).toBe("COST_NAMES_NONE_SAVED")
        expect(state.written).toEqual([])
        costNames = 3
        expect((await put({ tab: "general", costNamesFromListOnly: true })).status).toBe(200)
        expect(state.written).toEqual([{ costNamesFromListOnly: true }])
        expect(audited[0][3]).toMatchObject({ details: { costNamesFromListOnly: { old: false, new: true } } })
        // Off again, whatever the list holds.
        costNames = 0
        state.written = []
        expect((await put({ tab: "general", costNamesFromListOnly: false })).status).toBe(200)
        expect(state.written).toEqual([{ costNamesFromListOnly: false }])
        // A company without the Costs module isn't offered it.
        company.package = { hasCompanyManagement: false, hasHR: true }
        expect((await shown()).costNamesOffered).toBe(false)
    })

    it("shows the Super Admin the same cost names setting, from the company's own page", async () => {
        as("superAdmin")
        const { GET } = await import("@/app/api/companies/route")
        const shown = async () => (await (await GET(new Request(url("/api/companies?id=c1")))).json()).data
        expect(await shown()).toMatchObject({ costNamesFromListOnly: false, costNamesSaved: 3, costNamesOffered: true })
        company.package = { hasCompanyManagement: false, hasHR: true }
        expect((await shown()).costNamesOffered).toBe(false)
    })

    it("shows configured reimbursement methods to the Super Admin and indicates payroll availability", async () => {
        as("superAdmin")
        const { GET } = await import("@/app/api/companies/route")
        let selected = false
        prismaMock.company.findUnique = async ({ where, select }: any) => {
            selected = select?.reimbursementMethods === true
            return where.id === "c1" ? { ...company, reimbursementMethods: ["PAYSLIP"] } : null
        }
        const shown = async () => (await (await GET(new Request(url("/api/companies?id=c1")))).json()).data
        expect(await shown()).toMatchObject({ reimbursementMethods: ["PAYSLIP"], reimbursementPayrollAvailable: true })
        expect(selected).toBe(true)
        company.package = { hasCompanyManagement: true, hasHR: false }
        expect(await shown()).toMatchObject({ reimbursementMethods: ["PAYSLIP"], reimbursementPayrollAvailable: false })
    })

    it("lets the Super Admin save any tab's fields, the debt cap included", async () => {
        as("superAdmin")
        company.adminSettingsEnabled = false
        expect((await put({ companyId: "c1", tab: "payroll", debtRecoveryPercent: 50 })).status).toBe(200)
        expect(state.written).toEqual([{ debtRecoveryPercent: 50 }])
        expect(audited[0][3]).toMatchObject({ superAdminId: "sa" })
    })
})

describe("the company logo", () => {
    const remove = async () => (await import("@/app/api/companies/logo/route")).DELETE(new Request(url("/api/companies/logo?companyId=c1"), { method: "DELETE" }))

    it("is the company's to change only when Branding is shown to it", async () => {
        as("admin")
        expect((await remove()).status).toBe(403)
        company.adminSettingsTabs = ["branding"]
        expect((await remove()).status).toBe(200)
        expect(state.written).toEqual([{ logoUrl: null }])
    })

    it("is never another company's", async () => {
        company.adminSettingsTabs = ["branding"]
        as("otherAdmin")
        expect((await remove()).status).toBe(403)
    })
})

describe("the Super Admin's switch", () => {
    it("takes only tabs that may be shown, each once", () => {
        expect(updateCompanySchema.safeParse({ id: "c1", adminSettingsEnabled: true, adminSettingsTabs: ["general", "branding", "payroll"] }).success).toBe(true)
        expect(updateCompanySchema.safeParse({ id: "c1", adminSettingsTabs: ["roles"] }).success).toBe(false)
        expect(updateCompanySchema.safeParse({ id: "c1", adminSettingsTabs: ["general", "general"] }).success).toBe(false)
    })

    it("is the Super Admin's alone", async () => {
        as("admin")
        const { PUT } = await import("@/app/api/companies/route")
        expect((await PUT(withBody("PUT", "/api/companies", { id: "c1", adminSettingsTabs: ["general", "branding", "payroll"] }))).status).toBe(403)
    })

    it("is audited when it changes", async () => {
        as("superAdmin")
        const { PUT } = await import("@/app/api/companies/route")
        expect((await PUT(withBody("PUT", "/api/companies", { id: "c1", adminSettingsEnabled: false, adminSettingsTabs: ["general"] }))).status).toBe(200)
        expect(audited[0][3].details).toEqual({
            adminSettingsEnabled: { old: true, new: false },
            adminSettingsTabs: { old: ["general", "payroll"], new: ["general"] },
        })
    })
})

describe("the menu entry", () => {
    const visible = async () => (await (await import("@/app/api/company-settings/visible/route")).GET(new Request(url("/api/company-settings/visible")))).json()
    const SHELL = readFileSync("components/DashboardShell.tsx", "utf8")

    it("is offered by the same rule, asked afresh", async () => {
        as("admin")
        expect((await visible()).data).toEqual({ visible: true, cashAdvances: false, owner: false })
        company.adminSettingsEnabled = false
        expect((await visible()).data).toEqual({ visible: false, cashAdvances: false, owner: false })
        company.adminSettingsEnabled = true
        as("employee")
        expect((await visible()).data).toEqual({ visible: false, cashAdvances: false, owner: false })
        as("superAdmin")
        expect((await visible()).data).toEqual({ visible: false, cashAdvances: false, owner: false })
    })

    it("says, with it, whether the company uses cash advances, for My cash advance (CLIENTS_PLAN.md §7.5)", async () => {
        as("employee")
        company.cashAdvancesAllowed = true
        expect((await visible()).data).toEqual({ visible: false, cashAdvances: true, owner: false })
        company.cashAdvancesOn = false
        expect((await visible()).data).toEqual({ visible: false, cashAdvances: false, owner: false })
    })

    it("is asked again as the person moves around, since the layout does not re-render", () => {
        // The dashboard layout persists across client navigation.
        expect(SHELL).toContain("'/api/company-settings/visible'")
        expect(SHELL).toContain("useEffect(() => { recheckSettings() }, [pathname, recheckSettings])")
    })

    it("is asked again when the window comes back into focus, though the app turns that off (review on #5)", () => {
        // A Super Admin's change, made while the dashboard sat in another
        // window, reached it only on the next page.
        expect(readFileSync("app/providers.tsx", "utf8")).toContain("revalidateOnFocus: false")
        const entry = SHELL.slice(SHELL.indexOf("'/api/company-settings/visible'"))
        expect(entry.slice(0, entry.indexOf(")"))).toContain("revalidateOnFocus: true")
    })
})
