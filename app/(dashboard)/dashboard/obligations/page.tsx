import type { Prisma } from "@prisma/client"
import { shownStatus } from "@/lib/rating"
import { obligationsIn, obligationsWithStatus, showsArchive } from "@/lib/work-archive"
import { countingWithin, OVERDUE, overdueWork } from "@/lib/deadline-extension"
import { dueWeekObligations, isDueWeek } from "@/lib/due-week"
import { obligationsToDecide } from "@/lib/to-decide"
import { TO_DECIDE } from "@/lib/work-lists"
import { seenAt } from "@/lib/permissions/home"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import AccessDenied from "@/components/AccessDenied"
import { prisma } from "@/lib/prisma"
import ObligationsClient from "./ObligationsClient"
import { assignedToReportsWhere, and } from "@/lib/team-scope"
import { grantFor } from "@/lib/permissions/can"
import { dayRangeIn, filterTimeZone, periodIn } from "@/lib/services/filter-zone"
import { obligationsCompletedIn } from "@/lib/completed-work"
import { redirect } from "next/navigation"
import { askedPage, pageRedirect } from "@/lib/list-page"
import { placeFilters } from "@/lib/place-filters"
import { listSortOf, pageInOrder } from "@/lib/list-sort"

export default async function ObligationsPage(props: { searchParams: Promise<{ company?: string, page?: string, status?: string, archive?: string, completed?: string, search?: string, view?: string, highlight?: string }> }) {
    // Next 15 hands a page its dynamic segments and query string as
    // promises rather than plain objects, so they are awaited here and
    // the rest of the function reads them exactly as it did before.
    const searchParams = await props.searchParams

    const session = await getServerSession(authOptions)
    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (accountRefusal(session?.user ?? {})) return <AccessDenied />
    const { asked, page } = askedPage(searchParams.page)
    const limit = 10
    const skip = (page - 1) * limit

    let companyId: string | undefined = undefined
    if (searchParams.company) {
        const comp = await prisma.company.findUnique({ where: { name: searchParams.company } })
        if (comp) companyId = comp.id
    }

    const whereClause: any = {}
    const userCompanyId = (session?.user as any)?.companyId

    // What this person may see of the company's obligations: nothing beyond
    // their own without obligations.view, their team's at TEAM scope, the
    // company's at COMPANY, everything for a Super Admin.
    const scope = grantFor(session?.user as any, 'obligations.view')
    const userId = (session?.user as any)?.id
    // The time an obligation is overdue by, so the page and the browser's
    // first render agree on which are. A Server Component renders once per
    // request, so there's no later render for the clock to disagree with.
    // eslint-disable-next-line react-hooks/purity -- server-rendered once per request
    const now = Date.now()

    // A Team Leader's two tabs, as Tasks has (LATER_CHANGES_PLAN.md §7.16,
    // PR 441): their own, which it opens on, or their team's. Anyone else's
    // list has no tabs, so a `view` in the address changes nothing for them,
    // but for Home's number of a team's alone (below).
    let view: 'my' | 'active' = scope === 'TEAM' && searchParams.view === 'active' ? 'active' : 'my'
    // A notification opens the list with its obligation picked out: one of the
    // team's, not their own, is on the team's tab. A tab asked for is kept.
    if (scope === 'TEAM' && !searchParams.view && searchParams.highlight && userCompanyId) {
        const teams: any = { id: searchParams.highlight, companyId: userCompanyId }
        and(teams, assignedToReportsWhere(userId))
        and(teams, { NOT: { assignees: { some: { id: userId } } } })
        if (await prisma.obligation.count({ where: teams }) > 0) view = 'active'
    }

    if (scope === null) {
        whereClause.companyId = userCompanyId
        and(whereClause, { assignees: { some: { id: userId } } })
    } else if (scope === 'ALL') {
        if (companyId) {
            whereClause.companyId = companyId
        }
    } else {
        if (!userCompanyId) {
            return <ObligationsClient obligations={[]} total={0} page={1} totalPages={0} currentUserId={userId} view={view} now={now} />
        }
        whereClause.companyId = userCompanyId
        // A Team Leader sees their team's obligations — the rule
        // GET /api/obligations and the obligation page already apply. This
        // list used to be the one place a leader saw the whole company's,
        // and opening any of those outside the team was refused. Their own on
        // My obligations, the team's on its own tab (§7.16, PR 441); one
        // shared with someone on the team is on both.
        if (scope === 'TEAM') and(whereClause, view === 'active' ? assignedToReportsWhere(userId) : { assignees: { some: { id: userId } } })
        // The company's, opened from a number on Home that counted their
        // team's alone (§7.74): those it counted, with a filter that says so. Narrowing only.
        else if (searchParams.view === 'active') and(whereClause, assignedToReportsWhere(userId))
    }

    // Apply Filters from searchParams
    const { status, search, employeeId, dateFrom, dateTo, clientId } = searchParams as any

    if (search) {
        whereClause.title = { contains: search, mode: 'insensitive' }
    }
    if (employeeId && scope !== null) {
        // Composed, not assigned: a filter narrows the scope above, it never
        // replaces it.
        and(whereClause, { assignees: { some: { id: employeeId } } })
    }
    // Its client, or none (LATER_CHANGES_PLAN.md §7.7, 7a): narrowing, as the
    // person filter does, and not for someone who sees only their own.
    if (scope !== null) for (const narrower of placeFilters(clientId)) and(whereClause, narrower)

    // Days where the company is, not on the server's clock.
    const updatedAt = await dayRangeIn(dateFrom, dateTo, whereClause.companyId)
    if (updatedAt) whereClause.updatedAt = updatedAt

    // Due in a period by the date that counts, as the month's report counts what's still late (§7.73).
    const due = await periodIn((searchParams as any).due, whereClause.companyId)
    if (due) and(whereClause, countingWithin(due.gte, due.lt))
    // What waits for their own decision, as Home counts it (§7.74): their team's alone where the list is. Not
    // for someone who sees only their own, whose list has nothing they may decide.
    if ((searchParams as any)[TO_DECIDE] && scope !== null) {
        const self = session?.user as any
        and(whereClause, obligationsToDecide(searchParams.view === 'active' ? seenAt(self, 'TEAM') : self, self))
    }

    // Everything the filters above find, in the list and the archive alike.
    const found: Prisma.ObligationWhereInput = { ...whereClause }
    // The list, or its archive (UI_PLAN.md §4.9), unless what's picked says which itself.
    const archive = showsArchive(searchParams)
    const completed = await periodIn(searchParams.completed, whereClause.companyId)
    // By the same clock the rows are marked by.
    if (status === OVERDUE) and(whereClause, overdueWork(new Date(now)))
    // What Home's My work this week shows, which opened it (LATER_CHANGES_PLAN.md §7.74), by the company's own days.
    else if (isDueWeek(status)) and(whereClause, dueWeekObligations(status, new Date(now), await filterTimeZone(whereClause.companyId)))
    else if (status) and(whereClause, obligationsWithStatus(status))
    else if (!completed) and(whereClause, obligationsIn(archive))
    // Completed in a period (LATER_CHANGES_PLAN.md §7.73).
    if (completed) and(whereClause, obligationsCompletedIn(completed))

    // The rating setting an obligation's status is shown by.
    const company = { select: { obligationRatingOptional: true } } as const
    // What the list shows, and nothing else of the row.
    const shown = {
        id: true, title: true, status: true, completedUnratedAt: true, company, deadline: true, extendedTo: true, recurrence: true,
        createdAt: true, updatedAt: true, lastStatusUpdateBy: true,
        // Each name in Arabic too, for the page's language (PR 415).
        assignees: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        // Its client, in both languages (LATER_CHANGES_PLAN.md §7.7, 7a).
        client: { select: { name: true, nameAr: true } },
    } as const
    // In the order picked, across the whole list, not the page shown
    // (LATER_CHANGES_PLAN.md §7.33, 33c-3).
    const sort = listSortOf((searchParams as any).sortBy, (searchParams as any).sortOrder, archive)
    const asShown = <R extends { status: string; completedUnratedAt: Date | null; company: { obligationRatingOptional: boolean } | null }>(row: R) =>
        ({ ...row, company: undefined, status: shownStatus(row, row.company?.obligationRatingOptional) })
    const [rows, total] = await Promise.all([
        pageInOrder(sort, skip, limit, {
            keys: async () => (await prisma.obligation.findMany({ where: whereClause, select: { id: true, status: true, completedUnratedAt: true, company, updatedAt: true } })).map(asShown),
            byIds: ids => prisma.obligation.findMany({ where: { id: { in: ids } }, select: shown }),
            ordered: orderBy => prisma.obligation.findMany({ where: whereClause, select: shown, orderBy, skip, take: limit }),
            // By the date that counts, the one shown: its extension once extended (§7.34, 34a-1).
            dueKeys: () => prisma.obligation.findMany({ where: whereClause, select: { id: true, deadline: true, extendedTo: true } }),
        }),
        prisma.obligation.count({ where: whereClause })
    ])

    const totalPages = Math.ceil(total / limit)
    // A page past the last, as when its last obligation is deleted, goes to the last there is now.
    const elsewhere = pageRedirect('/dashboard/obligations', searchParams, asked, totalPages)
    if (elsewhere) redirect(elsewhere)
    // With nothing here, how many the other view has, whatever their status: a search says so, and an empty list where the rest is.
    const inOtherView = total === 0 ? await prisma.obligation.count({ where: { AND: [found, obligationsIn(!archive)] } }) : 0

    return (
        <ObligationsClient
            obligations={rows.map(asShown)}
            total={total}
            inOtherView={inOtherView}
            page={page}
            totalPages={totalPages}
            currentUserId={userId}
            view={view}
            now={now}
        />
    )
}
