import { MODULES, type ModuleKey } from './modules'
import { moduleForPagePath } from './features/routes'
import type { Module } from './features/bundles'
import type { Permission } from './permissions/catalogue'
import type { TranslationKey } from './translations'

/**
 * The side bar's groups (UI_PLAN.md §2.1, §2.2): grouped by what people do,
 * each item shown only to those who may use it, and a group hidden when
 * nothing in it is.
 *
 * Here rather than in DashboardShell because the Company Settings screen
 * draws a preview of the side bar (CompanyModulesCard), and two files
 * deciding the order apart is how a preview stops matching what it shows.
 */

/** One of the app's own pages, which a company can't rename, unlike its modules (lib/modules.ts). */
type PageKey =
    | 'checkIn' | 'taskRequests' | 'owners' | 'attendance' | 'myAttendance' | 'payroll' | 'myPayslips' | 'myCashAdvance' | 'companySettings' | 'savedLists' | 'companyAuditLogs'
    | 'companies' | 'packages' | 'allUsers'
    | 'roleTemplates' | 'policyTemplates' | 'publicHolidays' | 'terminalBrands' | 'clientMessages'
    | 'superAdmins' | 'whoCan'
    | 'checkIns' | 'taskLocations' | 'auditLogs' | 'systemHealth' | 'systemSettings'

export type SideBarItemKey = ModuleKey | PageKey

/** The app's own pages: where each goes, and its name. Its icon is lib/side-bar-icons.ts's, as every item's is. */
export const PAGES: Record<PageKey, { href: string; labelKey: TranslationKey }> = {
    checkIn: { href: '/dashboard/check-in', labelKey: 'ci_title' },
    // Task requests, under Requests in the side bar, which folds open to show
    // both (LATER_CHANGES_PLAN.md §7.55, mockup 7LNsohnhmyYtoRLwpaTMjz).
    taskRequests: { href: '/dashboard/requests/task-requests', labelKey: 'task_requests' },
    // The company's owners, beside Employees, whose list they leave (LATER_CHANGES_PLAN.md §7.3, step 3c, PR 429).
    owners: { href: '/dashboard/owners', labelKey: 'owners_title' },
    attendance: { href: '/dashboard/attendance', labelKey: 'attendance_title' },
    // The same page, for someone who sees only their own punches on it.
    myAttendance: { href: '/dashboard/attendance', labelKey: 'my_attendance' },
    payroll: { href: '/dashboard/payroll', labelKey: 'payroll' },
    myPayslips: { href: '/dashboard/documents', labelKey: 'my_payslips' },
    // Everyone's own cash advance (CLIENTS_PLAN.md §7.5).
    myCashAdvance: { href: '/dashboard/cash-advances/mine', labelKey: 'my_cash_advance' },
    companySettings: { href: '/dashboard/settings', labelKey: 'company_settings_title' },
    // The saved lists of cost names and task titles (CLIENTS_PLAN.md §5.6).
    savedLists: { href: '/dashboard/lists', labelKey: 'saved_lists_title' },
    // The company's own audit log; auditLogs, below, is the Super Admin's of every company, at the same address.
    companyAuditLogs: { href: '/dashboard/audit-logs', labelKey: 'audit_logs' },
    companies: { href: '/dashboard/companies', labelKey: 'companies' },
    packages: { href: '/dashboard/packages', labelKey: 'packages' },
    allUsers: { href: '/dashboard/all-users', labelKey: 'all_users' },
    roleTemplates: { href: '/dashboard/role-templates', labelKey: 'role_templates_title' },
    policyTemplates: { href: '/dashboard/policy-templates', labelKey: 'ptpl_title' },
    publicHolidays: { href: '/dashboard/public-holidays', labelKey: 'public_holidays_title' },
    // The brands of fingerprint terminal companies pick from (ATTENDANCE_PLAN.md §17.9, PR 279).
    terminalBrands: { href: '/dashboard/terminal-brands', labelKey: 'tbrand_title' },
    // Nizmo's client messages on WhatsApp (CLIENT_PORTAL_PLAN.md §7.1, PR 347).
    clientMessages: { href: '/dashboard/client-messages', labelKey: 'cmsg_nav' },
    superAdmins: { href: '/dashboard/super-admins', labelKey: 'super_admins' },
    whoCan: { href: '/dashboard/who-can', labelKey: 'who_can_title' },
    checkIns: { href: '/dashboard/check-ins', labelKey: 'chk_title' },
    // The trial of the signs of a fake location on tasks (LATER_CHANGES_PLAN.md §7.83).
    taskLocations: { href: '/dashboard/task-locations', labelKey: 'tloc_title' },
    auditLogs: { href: '/dashboard/audit-logs', labelKey: 'audit_logs' },
    systemHealth: { href: '/dashboard/health', labelKey: 'system_health' },
    systemSettings: { href: '/dashboard/system-settings', labelKey: 'system_settings' },
}

export type SideBarGroup = {
    key: string
    /** Its name above it; none for the items at the top and at the bottom. */
    labelKey: TranslationKey | null
    items: SideBarItemKey[]
}

/** A company's people's side bar (§2.1), in order. */
export const COMPANY_GROUPS: readonly SideBarGroup[] = [
    { key: 'top', labelKey: null, items: ['dashboard', 'checkIn'] },
    { key: 'work', labelKey: 'nav_group_work', items: ['tasks', 'obligations'] },
    { key: 'clients', labelKey: 'nav_group_clients', items: ['clients', 'locations', 'records'] },
    // One Requests item: day off, name changes and role requests are kinds on its page (§2.3, part 5c).
    // Task requests sits under Requests, which folds open to show both (§7.55).
    { key: 'people', labelKey: 'nav_group_people', items: ['employees', 'owners', 'attendance', 'requests', 'taskRequests'] },
    { key: 'money', labelKey: 'nav_group_money', items: ['costs', 'payroll'] },
    { key: 'me', labelKey: 'nav_group_me', items: ['myAttendance', 'myPayslips', 'myCashAdvance'] },
    // How the company is set up, not daily work (decided on 2026-10-31). Roles and access was here
    // until the owner took it out of the app on 2026-12-14 (LATER_CHANGES_PLAN.md §7.59).
    { key: 'bottom', labelKey: null, items: ['companySettings', 'savedLists', 'companyAuditLogs'] },
]

/** The Super Admin's own pages (§2.2), after the company's. */
export const SUPER_ADMIN_GROUPS: readonly SideBarGroup[] = [
    { key: 'customers', labelKey: 'nav_group_customers', items: ['companies', 'packages', 'allUsers'] },
    { key: 'templates', labelKey: 'nav_group_templates', items: ['roleTemplates', 'policyTemplates', 'publicHolidays', 'terminalBrands', 'clientMessages'] },
    { key: 'access', labelKey: 'nav_group_access', items: ['superAdmins', 'whoCan'] },
    { key: 'operations', labelKey: 'nav_group_operations', items: ['checkIns', 'taskLocations', 'auditLogs', 'systemHealth', 'systemSettings'] },
]

/** What decides who sees which item. */
export type SideBarViewer = {
    superAdmin: boolean
    can: (permission: Permission) => boolean
    /** They hold it for the whole company, not only a team (PR 429). */
    companyWide?: (permission: Permission) => boolean
    /** The company's package includes the module: always, for the Super Admin. */
    has: (module: Module) => boolean
    /** Inside the Nizmo app, for a company with the Mobile App add-on: where a phone can check in. */
    checkIn: boolean
    /** This person sees their company's settings (ATTENDANCE_PLAN.md §5.2). */
    companySettings: boolean
    /** Their company uses cash advances (CLIENTS_PLAN.md §7.6). */
    cashAdvances: boolean
    /** An owner now, with no attendance of their own (LATER_CHANGES_PLAN.md §7.3, PR 428). */
    owner?: boolean
}

/**
 * Who is offered each module that not everyone is: the permission its page
 * needs. Everyone else sees the rest of the modules their package includes.
 */
export const MODULE_PERMISSION: Partial<Record<ModuleKey, Permission>> = {
    costs: 'tasks.pay',
    employees: 'employees.view',
    clients: 'clients.view',
    locations: 'locations.view',
}

/** The module an item's page is in, where it's one a package can leave out (lib/features/routes.ts). */
export function itemModule(key: SideBarItemKey): Module | null {
    return moduleForPagePath(key in PAGES ? PAGES[key as PageKey].href : MODULES[key as ModuleKey].href)
}

/** Whether this person is shown an item. */
export function shows(key: SideBarItemKey, v: SideBarViewer): boolean {
    // What the company's package doesn't include isn't there, for anyone in it
    // (DESIGN.md §5.1, decided by the product owner on 2026-11-05). It was,
    // faded and with a padlock, as the way to find out what else the product
    // does, and Attendance was there for whoever would run it.
    // Not named `module`: Next forbids that identifier (no-assign-module-variable).
    const gated = itemModule(key)
    if (gated && !v.has(gated)) return false
    // Attendance is everyone's own punches; it's under People for someone who
    // sees other people's too, and theirs alone under Me otherwise (§2.1). The
    // Super Admin has none of their own, and sees the picked company's (§2.2).
    const seesOthersAttendance = v.can('attendance.view_team') || v.can('attendance.correct')
    switch (key) {
        case 'checkIn': return !v.superAdmin && v.checkIn
        // For whoever asks for tasks, reviews what's asked, or makes the
        // tasks, in a company with Tasks (§7.55); the Super Admin sees them all.
        case 'taskRequests': return v.has('TASKS')
            && (v.superAdmin || v.can('task_requests.create') || v.can('task_requests.approve') || v.can('tasks.create'))
        // For whoever sees the whole company's people: a team has no Admins,
        // and only an Admin is an owner (PR 429).
        case 'owners': return !!v.companyWide?.('employees.view')
        case 'attendance': return v.superAdmin || seesOthersAttendance
        // Not for an owner now: there's nothing there for them (PR 428).
        case 'myAttendance': return !v.superAdmin && !seesOthersAttendance && !v.owner
        // A Team Leader manages people, not pay.
        case 'payroll': return v.can('payroll.view')
        // The Super Admin is nobody's employee, and has no payslips.
        case 'myPayslips': return !v.superAdmin
        // Everyone's own, where the company uses cash advances (CLIENTS_PLAN.md §7.5).
        case 'myCashAdvance': return !v.superAdmin && v.cashAdvances
        case 'companySettings': return v.companySettings
        // For whoever renames, merges or archives names (CLIENTS_PLAN.md §5.7,
        // PR 379), in a company with Tasks.
        case 'savedLists': return v.can('lists.rename') || v.can('lists.merge') || v.can('lists.archive')
        // For whoever's role has it; the Super Admin's own is under Operations.
        case 'companyAuditLogs': return !v.superAdmin && v.can('audit.view')
        // Its tabs: Employee costs, for whoever pays them, Charged to
        // clients, for whoever sees charges (CLIENTS_PLAN.md §6.4), and Cash
        // advances, for whoever sees them where they're used (§7.5); and
        // Expenses, or My costs for whoever adds only their own
        // (LATER_CHANGES_PLAN.md §7.25); and Client expenses, for whoever
        // records or approves them (§7.46, Codex on PR 528).
        case 'costs': return v.can('tasks.pay') || v.can('charges.view') || (v.cashAdvances && v.can('cash_advances.view'))
            || v.can('expenses.add_own') || v.can('expenses.approve') || v.can('expenses.pay')
            || v.can('client_expenses.record') || v.can('client_expenses.approve')
            // Whoever deletes others' before approval sees what waits on both (§7.66).
            || v.can('costs.delete_waiting')
    }
    if (key in PAGES) return v.superAdmin
    const permission = MODULE_PERMISSION[key as ModuleKey]
    return permission ? v.can(permission) : true
}

/** The groups this person sees, each with only the items they're shown; a group with none is left out. */
export function sideBarFor(v: SideBarViewer): SideBarGroup[] {
    return [...COMPANY_GROUPS, ...(v.superAdmin ? SUPER_ADMIN_GROUPS : [])]
        .map(group => ({ ...group, items: group.items.filter(key => shows(key, v)) }))
        .filter(group => group.items.length > 0)
}
