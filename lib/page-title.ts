import type { TranslationKey } from "@/lib/translations"

/**
 * Route → browser tab title.
 *
 * Kept as plain data and pure functions, separate from the component that
 * applies them, so the mapping can be tested without React: the failure this
 * guards against is a route pointed at a translation key that does not exist,
 * which would name the tab after nothing. The keys are typed, so typecheck
 * refuses one that isn't there.
 */

export const APP_NAME = "Nizmo"

// Keyed by route prefix, valued by translation key. Only sections with a name
// worth showing; anything unmatched falls back to the bare app name rather than
// inventing a label out of the URL.
export const ROUTE_TITLE_KEYS: ReadonlyArray<readonly [string, TranslationKey]> = [
    ["/dashboard/tasks", "tasks"],
    ["/dashboard/obligations", "obligations"],
    ["/dashboard/requests/history", "history"],
    ["/dashboard/requests", "requests"],
    ["/dashboard/day-off-requests", "day_off_requests"],
    ["/dashboard/records", "records"],
    ["/dashboard/costs/expenses/statement", "expense_statement_title"],
    ["/dashboard/costs", "costs"],
    ["/dashboard/employees", "employees"],
    ["/dashboard/clients", "clients"],
    ["/dashboard/locations", "locations"],
    ["/dashboard/lists", "saved_lists_title"],
    ["/dashboard/tax-export", "tax_export_title"],
    ["/dashboard/super-admins", "super_admins"],
    ["/dashboard/companies", "companies"],
    ["/dashboard/packages", "packages"],
    ["/dashboard/public-holidays", "public_holidays_title"],
    ["/dashboard/attendance", "attendance_title"],
    ["/dashboard/all-users", "all_users"],
    ["/dashboard/audit-logs", "audit_logs"],
    ["/dashboard/health", "system_health"],
    ["/dashboard/check-ins", "chk_title"],
    ["/dashboard/task-locations", "tloc_title"],
    ["/dashboard/check-in", "ci_title"],
    ["/dashboard/system-settings", "system_settings"],
    ["/dashboard/security-settings", "security_settings_nav"],
    ["/dashboard/profile-requests", "profile_requests"],
    ["/dashboard/usernames", "view_usernames"],
    ["/dashboard/maintenance", "maintenance_mode_header"],
    // How to set up a fingerprint terminal (PR 356).
    ["/dashboard/settings/terminal-guide", "att_guide_button"],
    // What the office's tax server left to do (TAX_SERVER_PLAN.md).
    ["/dashboard/settings/tax-server-problems", "tax_run_title"],
    ["/dashboard/settings/tax-server-guide", "tax_guide_button"],
    ["/dashboard/clients/not-matched", "tax_match_title"],
    ["/dashboard", "dashboard"],
    // The client's area.
    ["/portal/tax-authority", "tax_from_authority"],
    ["/portal/documents", "portal_documents"],
    ["/portal/statements", "portal_statements"],
    ["/portal/password", "portal_password_title"],
    ["/portal/security", "security_settings_nav"],
    ["/portal/notification-preferences", "portal_notification_preferences"],
    ["/portal", "tax_position"],
] as const

// Sorted once at module load rather than per navigation. Longest prefix wins, so
// /requests/history is not swallowed by /requests, and /dashboard does not
// swallow any of its children.
const BY_SPECIFICITY = [...ROUTE_TITLE_KEYS].sort((a, b) => b[0].length - a[0].length)

export function resolveTitleKey(pathname: string): TranslationKey | null {
    // Whole-segment match only: /dashboard/taskspecial is not the tasks page.
    const match = BY_SPECIFICITY.find(
        ([prefix]) => pathname === prefix || pathname.startsWith(prefix + "/")
    )
    return match ? match[1] : null
}

/**
 * The page, then whose it is: the signed-in person's company, or Nizmo
 * (THIRD_CHANGES_PLAN.md §1.3). The page is first, so it still shows in a
 * narrow tab: a company's name can be 50 characters.
 */
export function buildTitle(section: string | null, company?: string | null): string {
    const owner = company || APP_NAME
    return section ? `${section} — ${owner}` : owner
}

// Pages that send a title of their own from the server, which the browser
// names a printed PDF by, such as a client's tax position statement
// (CLIENT_PORTAL_PLAN.md §12 step 12b; PR 353). The app's title for each
// page leaves theirs as it is.
const OWN_TITLES: ReadonlyArray<RegExp> = [/^\/dashboard\/clients\/[^/]+\/tax-statement$/, /^\/portal\/statement$/]

export function ownsItsTitle(pathname: string): boolean {
    return OWN_TITLES.some(own => own.test(pathname))
}
