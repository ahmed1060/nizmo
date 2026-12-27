/**
 * The tabs of a company's settings (ATTENDANCE_PLAN.md §5.1). Adding a
 * category is one entry here plus its component in CompanySettingsTabs.
 *
 * Plain data, so the server reads the same list the screen does: which tab a
 * field belongs to, and which tabs a company's own people may ever be shown
 * (§5.2).
 */

import type { Module } from "@/lib/features/bundles"
import type { Permission } from "@/lib/permissions/catalogue"

export type CompanySettingsTab = {
    key: string
    labelKey: string
    /**
     * Whether the Super Admin may show this tab to the company's own people.
     * Package, module names and icons, roles, and the switch that shows the
     * tabs are the Super Admin's policy, so they never are.
     */
    adminEligible: boolean
    /** The company fields this tab saves through the company settings API. */
    fields: readonly string[]
    /** Of those, the ones only the Super Admin sets, even when the tab is shown. */
    superAdminOnly?: readonly string[]
    /** A module the company must hold for the tab to exist for it at all. */
    module?: Module
    /**
     * A permission that shows the tab to whoever holds it in the company,
     * whatever the Super Admin's switch and ticks say, where the tab exists
     * for it. Only the client portal's (CLIENT_PORTAL_PLAN.md §7.1, PR 349).
     * One with a `where` opens it only while the Super Admin's switch it names
     * is on for the company: without it, there's nothing on the tab to do.
     */
    permissions?: readonly { permission: Permission; where?: "taxServerSetupByCompany" }[]
    /**
     * Opens to the company's Admins, whatever the switch and ticks say, where
     * the tab exists for it: the Notifications tab, whose choices are the
     * owner's, or theirs while there's none (TAX_SERVER_PLAN.md §5).
     */
    admins?: true
}

export const COMPANY_SETTINGS_TABS = [
    {
        key: "general", labelKey: "settings_tab_general", adminEligible: true,
        fields: ["autoVerifyLocation", "deviceNoticesOn", "cashAdvancesAllowed", "cashAdvancesOn", "cashAdvancesForPurposes", "costNamesFromListOnly", "confirmHighRisk", "ratingDetailsShown", "employeeAppraisal", "appraisalTopForEveryone", "companyReportsOn", "receiptsAsked", "receiptFrom", "clientExpenseCorrections", "reimbursementMethods"],
        // Cash advances (CLIENTS_PLAN.md §7.6): the Super Admin allows them,
        // and the company's Admin switches them off and on again.
        superAdminOnly: ["cashAdvancesAllowed"],
        // Cost names only from the saved list (CLIENTS_PLAN.md §6.9): the
        // company's own Admin switches it, as it's the company's way of working.
        // The high-risk confirmation (ROLES_PLAN.md §6.15): its Admin turns
        // it off for the company, where it's on for every company.
        // What people see of their own ratings (LATER_CHANGES_PLAN.md §7.6):
        // the company's choice, as its way of working.
    },
    // The logo has its own endpoint (app/api/companies/logo), which asks the
    // same question of this entry. The brand colour is saved here
    // (UI_PLAN.md §4.6), so it follows the logo's rule.
    { key: "branding", labelKey: "settings_tab_branding", adminEligible: true, fields: ["brandColour"] },
    {
        key: "payroll", labelKey: "settings_tab_payroll", adminEligible: true,
        fields: ["payrollDay", "paydayLastDay", "paydayNextMonth", "paydayMove", "payrollCloseDay", "payslipsVisible", "timezone", "debtRecoveryPercent"],
        // How much of a debt comes out of one payslip is a term of the
        // contract with the company, not a setting the company tunes.
        superAdminOnly: ["debtRecoveryPercent"],
    },
    // Schedules, overrides, who works which, and holidays (ATTENDANCE_PLAN.md
    // §7). Its own API under /api/attendance, which asks the same questions.
    {
        key: "attendance", labelKey: "settings_tab_attendance", adminEligible: true, module: "ATTENDANCE",
        fields: ["terminalsSetupByCompany", "terminalsDirectAllowed", "permissionLeftShown", "taskCheckInsCount"],
        // Whether the company sets its own fingerprint terminals up, or the
        // Super Admin does (ATTENDANCE_PLAN.md §17.10), and whether its
        // terminals may send their scans straight to Nizmo (§17.8, PR 295).
        superAdminOnly: ["terminalsSetupByCompany", "terminalsDirectAllowed"],
        // Whether each person sees what's left of their own permission hours
        // (LATER_CHANGES_PLAN.md §7.18): the company's to switch, as its other
        // attendance settings are.
    },
    { key: "tasks", labelKey: "tasks", adminEligible: true, module: "TASKS", fields: ["taskRatingOptional"] },
    { key: "obligations", labelKey: "obligations", adminEligible: true, module: "OBLIGATIONS", fields: ["obligationRatingOptional"] },
    { key: "roles", labelKey: "settings_tab_roles", adminEligible: false, fields: [] },
    // The company's copy of the client messages on WhatsApp
    // (CLIENT_PORTAL_PLAN.md §7.1, PR 349): for whoever holds
    // client_messages.manage, where the package has the client portal. Its
    // changes go through /api/company-messages, never this tab's fields. And
    // its tax server, for whoever holds tax.manage_server.
    {
        key: "client_portal", labelKey: "settings_tab_client_portal", adminEligible: false, module: "TAX_POSITION",
        permissions: [{ permission: "client_messages.manage" }, { permission: "tax.manage_server", where: "taxServerSetupByCompany" }],
        // Whether the company sets its own tax server up, or the Super Admin
        // does (TAX_SERVER_PLAN.md).
        fields: ["taxServerSetupByCompany"], superAdminOnly: ["taxServerSetupByCompany"],
    },
    // What reaches clients from the Tax Authority by itself. Saved through
    // /api/company-messages/tax-notices, which asks who may change it.
    { key: "notifications", labelKey: "notifications", adminEligible: false, module: "TAX_POSITION", admins: true, fields: [] },
    { key: "modules", labelKey: "settings_tab_modules", adminEligible: false, fields: [] },
    // Which of these the company's own people see: the Super Admin's switch.
    { key: "access", labelKey: "settings_tab_access", adminEligible: false, fields: [] },
] as const satisfies readonly CompanySettingsTab[]

export type CompanySettingsTabKey = (typeof COMPANY_SETTINGS_TABS)[number]["key"]

export function settingsTab(key: string | null | undefined): CompanySettingsTab | undefined {
    return (COMPANY_SETTINGS_TABS as readonly CompanySettingsTab[]).find(t => t.key === key)
}

export function isSettingsTabKey(key: string | null | undefined): key is CompanySettingsTabKey {
    return !!settingsTab(key)
}
