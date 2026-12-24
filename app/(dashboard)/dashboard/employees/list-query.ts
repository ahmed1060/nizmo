/**
 * The Employees list's request to GET /api/users. Every filter and the sort
 * go to the server: the list is paged, so anything done in the browser would
 * only apply to the ten people on the page it was sent.
 */
export type EmployeesQuery = {
    page: number
    limit: number
    companyId?: string | null
    /** Seeing only a team, a person doesn't list the company's Admins. */
    teamOnly: boolean
    /** The viewer, who isn't listed among the people they manage. */
    viewerId?: string
    search?: string
    status?: string
    role?: string
    teamLeaderId?: string
    /** `default` is the server's to say: by performance, for whoever sees it, or else by name (§7.72). */
    sort?: 'name' | 'role' | 'points' | 'performance' | 'default'
    appraisal?: boolean
    /** The period performance is over (lib/appraisal-period.ts). */
    period?: string
    order?: 'asc' | 'desc'
    /** Only the names still missing a language (LATER_CHANGES_PLAN.md §3.1, step 5, PR 405). */
    names?: 'missing'
    /** How many those are, over everyone the list is for, for whoever is told. */
    countNames?: boolean
    /** The page's language, which the names are sorted in. */
    lang?: 'en' | 'ar'
    /**
     * Only the owners now, for the Owners list, or everyone but them, for
     * the Employees list (LATER_CHANGES_PLAN.md §7.3, step 3c, PR 429).
     */
    owners?: 'only' | 'leave'
}

export function employeesListUrl(q: EmployeesQuery): string {
    const params = new URLSearchParams()
    if (q.companyId) params.set('companyId', q.companyId)
    params.set('page', String(q.page))
    params.set('limit', String(q.limit))
    params.set('excludeRole', q.teamOnly ? 'ADMIN,SUPER_ADMIN' : 'SUPER_ADMIN')
    if (q.viewerId) params.set('excludeUserId', q.viewerId)
    if (q.search) params.set('search', q.search)
    if (q.status) params.set('status', q.status)
    if (q.role) params.set('role', q.role)
    // Filtering rather than grouping, deliberately: a team's members don't
    // fall on one page, so a grouped view would show the same team heading on
    // page one and page three with different people under it.
    if (q.teamLeaderId) params.set('teamLeaderId', q.teamLeaderId)
    if (q.appraisal) params.set('appraisal', '1')
    if (q.period) params.set('period', q.period)
    if (q.sort) {
        params.set('sort', q.sort)
        params.set('order', q.order ?? 'asc')
    }
    if (q.names) params.set('names', q.names)
    if (q.countNames) params.set('counts', 'names')
    if (q.lang) params.set('lang', q.lang)
    if (q.owners) params.set('owners', q.owners)
    return `/api/users?${params.toString()}`
}
