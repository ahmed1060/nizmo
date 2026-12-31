import { type Module } from "./bundles"

/**
 * Which module each API path belongs to.
 *
 * One table, consulted by one check in withStandardHandler. The alternative —
 * a requireFeature call in each of sixty route files — is how gating rots: the
 * sixty-first route gets added without one and nobody notices, because nothing
 * fails.
 *
 * Only paths that belong to a gated module need an entry. Anything unlisted is
 * Core and ungated, which is the safe direction to be wrong in: a missed entry
 * leaves a feature open rather than locking a paying customer out of something
 * they bought.
 */
const API_MODULE_ROUTES: ReadonlyArray<readonly [string, Module]> = [
    // --- Company Management ---
    ['/api/tasks', 'TASKS'],
    ['/api/templates', 'TASKS'],          // the bulk-upload template is a Tasks feature
    ['/api/obligations', 'OBLIGATIONS'],
    ['/api/records', 'RECORDS'],
    ['/api/clients', 'CLIENTS'],
    ['/api/locations', 'CLIENTS'],      // a client's places, and the shared ones (CLIENTS_PLAN.md §2)
    ['/api/lists', 'TASKS'],            // the saved lists of cost names and task titles (CLIENTS_PLAN.md §5)
    ['/api/charges', 'COSTS'],          // a task's costs as its client's charges, as their Costs tab is (CLIENTS_PLAN.md §6)
    ['/api/cash-advances', 'COSTS'],    // employees' cash advances, which pay task costs, as their Costs tab is (CLIENTS_PLAN.md §7)
    ['/api/client-expenses', 'COSTS'],
    ['/api/client-fees', 'COSTS'],      // recurring client fees, kept on the same tab (LATER_CHANGES_PLAN.md §7.61)
    ['/api/expenses', 'COSTS'],         // costs with no task, as their Expenses tab and My costs are (LATER_CHANGES_PLAN.md §7.25)

    // --- HR ---
    ['/api/day-off-requests', 'DAY_OFF'],
    ['/api/admin/day-off-requests', 'DAY_OFF'],
    ['/api/day-off-years', 'DAY_OFF'],  // each closed year's leave credit, and carrying what's left of it (LATER_CHANGES_PLAN.md §7.82)
    // The monthly run and everything that comes out of it. Listed as one
    // prefix rather than five entries, so the next route under it inherits the
    // gate instead of being the one that ships without it.
    ['/api/payroll', 'PAYROLL'],
    // The documents the run produces. An employee reads their own payslip
    // here, which is not a manager action — but it is still payroll, and a
    // company without the module has no payslips to read.
    ['/api/payslips', 'PAYROLL'],
    ['/api/settlements', 'PAYROLL'],
    // Debts are payroll's, raised by a floored payslip or a settlement and
    // collected out of the next month. Listed the moment the route existed,
    // rather than discovered by the next audit.
    ['/api/debts', 'PAYROLL'],

    // --- Attendance (either add-on) ---
    // Listed before any route exists under it, so the first one inherits the
    // gate rather than being the one that ships without it.
    ['/api/attendance', 'ATTENDANCE'],

    // --- Client portal ---
    // A client's claims on the tax portal, shown on its page
    // (CLIENT_PORTAL_PLAN.md §3.5).
    ['/api/tax-claims', 'TAX_POSITION'],
    ['/api/tax-notices', 'TAX_POSITION'],
    // A client's people who sign in to the client portal (§5.2).
    ['/api/client-accounts', 'TAX_POSITION'],
    // A client's responsible accountant, whom its people write to (§7, PR
    // 343): longer than /api/clients, so it's this module's, not the
    // client's own.
    ['/api/clients/accountant', 'TAX_POSITION'],
    // The company's own copy of the client messages on WhatsApp (§7.1, PR
    // 348). Nizmo's own, under /api/client-messages, stay the Super Admin's
    // whatever a package has.
    ['/api/company-messages', 'TAX_POSITION'],
    // What the office's tax server sent for no client here (TAX_SERVER_PLAN.md).
    ['/api/tax-server-clients', 'TAX_POSITION'],
] as const

/**
 * Per-path-and-method entries, for endpoints under a Core or
 * Company-Management path that actually belong to another bundle.
 *
 * These are the crossings the plan calls out: a Tasks feature writing into
 * payroll, or a people-shaped endpoint living under /api/users. Listed
 * explicitly rather than folded into the prefixes above, because prefix
 * matching cannot express "this one child of /api/users is HR while its
 * siblings are Core".
 */
const API_MODULE_PATTERNS: ReadonlyArray<readonly [RegExp, Module]> = [
    // The penalty on a task: a Tasks feature that reads, updates and creates a
    // SalaryRecord — an operations action writing into payroll. Listed before
    // the /api/tasks prefix so it resolves to HR rather than to Tasks, which a
    // Company-Management-only company does hold. The automated payroll
    // machinery behind it keeps running; only this manual action is gated.
    [/^\/api\/tasks\/[^/]+\/penalty$/, 'SALARY_ADJUSTMENTS'],
    // Bulk team assignment. Listed before the /api/users/[id] patterns below
    // because "team" would otherwise be read as a user id, and gated to
    // EMPLOYEES rather than sold separately: a company must never be able to
    // hold Team Leader accounts whose access stays company-wide because they
    // did not buy the thing that narrows it. The weaker security posture
    // cannot be the cheaper one.
    [/^\/api\/users\/team$/, 'EMPLOYEES'],
    // Bonuses, deductions and their rollback: HR money, reached from the
    // employee directory, which is Core.
    [/^\/api\/users\/[^/]+\/(bonus|deduction|adjustments)(\/|$)/, 'SALARY_ADJUSTMENTS'],
    // Salary and cost history: the record of HR money.
    [/^\/api\/users\/[^/]+\/(salary-history|costs-history)$/, 'PAYROLL'],
    // A person's debts, payslips and settlements: payroll money, reached
    // from the employee directory, which is Core.
    [/^\/api\/users\/[^/]+\/(debts|payslips|settlements)$/, 'PAYROLL'],
    // Leave history belongs with leave.
    [/^\/api\/users\/[^/]+\/day-off-history$/, 'DAY_OFF'],
    // Task costs and payment tracking — Company Management, under /api/tasks
    // already, but named here so the intent is recorded rather than inherited.
    [/^\/api\/tasks\/payment(\/|$)/, 'COSTS'],
] as const

// Longest prefix first, so a more specific path is never swallowed by a shorter
// one that happens to share its opening.
const BY_SPECIFICITY = [...API_MODULE_ROUTES].sort((a, b) => b[0].length - a[0].length)

/**
 * The module an API path belongs to, or null when it is Core and ungated.
 * Patterns are consulted first: they exist precisely to override the prefixes.
 */
export function moduleForApiPath(pathname: string): Module | null {
    for (const [pattern, module] of API_MODULE_PATTERNS) {
        if (pattern.test(pathname)) return module
    }
    for (const [prefix, module] of BY_SPECIFICITY) {
        if (pathname === prefix || pathname.startsWith(prefix + '/')) return module
    }
    return null
}

/**
 * Which module a dashboard page belongs to. Separate table from the API one:
 * the URL spaces are different, and conflating them would mean a page path
 * accidentally matching an API prefix.
 */
export const PAGE_MODULE_ROUTES: ReadonlyArray<readonly [string, Module]> = [
    ['/dashboard/tasks', 'TASKS'],
    ['/dashboard/obligations', 'OBLIGATIONS'],
    ['/dashboard/records', 'RECORDS'],
    ['/dashboard/clients', 'CLIENTS'],
    ['/dashboard/locations', 'CLIENTS'],
    ['/dashboard/lists', 'TASKS'],
    ['/dashboard/costs', 'COSTS'],
    // Cash advances pay task costs (CLIENTS_PLAN.md §7), so they're the Costs
    // module's, as its layout guards them.
    ['/dashboard/cash-advances', 'COSTS'],
    ['/dashboard/day-off-requests', 'DAY_OFF'],
    ['/dashboard/payroll', 'PAYROLL'],
    ['/dashboard/documents', 'PAYROLL'],
    ['/dashboard/attendance', 'ATTENDANCE'],
    ['/dashboard/check-in', 'ATTENDANCE'],
    // The tax portal's export button's page (CLIENT_PORTAL_PLAN.md §10, PR 319):
    // it makes the file a client's Tax position takes, so it's the client portal's.
    ['/dashboard/tax-export', 'TAX_POSITION'],
    // A company's client message's editor (CLIENT_PORTAL_PLAN.md §7.1, PR 349),
    // opened from the Client portal tab of its own settings.
    ['/dashboard/settings/client-messages', 'TAX_POSITION'],
    // What the office's tax server didn't finish, opened from the same tab, and
    // the clients it sent that aren't matched (TAX_SERVER_PLAN.md).
    ['/dashboard/settings/tax-server-problems', 'TAX_POSITION'],
    ['/dashboard/settings/tax-server-guide', 'TAX_POSITION'],
    ['/dashboard/clients/not-matched', 'TAX_POSITION'],
    // How to set up a fingerprint terminal (ATTENDANCE_PLAN.md §17.7, PR 356),
    // opened from Fingerprint terminals on the Attendance tab.
    ['/dashboard/settings/terminal-guide', 'ATTENDANCE'],
] as const

const PAGES_BY_SPECIFICITY = [...PAGE_MODULE_ROUTES].sort((a, b) => b[0].length - a[0].length)

export function moduleForPagePath(pathname: string): Module | null {
    const match = PAGES_BY_SPECIFICITY.find(
        ([prefix]) => pathname === prefix || pathname.startsWith(prefix + '/')
    )
    return match ? match[1] : null
}
