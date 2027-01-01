import type { Prisma } from '@prisma/client'
import { shownStatus } from "@/lib/rating"
import { countingWithin, OVERDUE, overdueWork } from "@/lib/deadline-extension"
import { dueWeekTasks, isDueWeek } from "@/lib/due-week"
import { tasksToDecide } from "@/lib/to-decide"
import { TO_DECIDE } from "@/lib/work-lists"
import { seenAt } from "@/lib/permissions/home"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import AccessDenied from "@/components/AccessDenied"
import { prisma } from "@/lib/prisma"
import { showsArchive, tasksIn, tasksWithStatus, WITH_ARCHIVE } from "@/lib/work-archive"
import TasksClient from "./TasksClient"
import { and, assignedToReportsWhere, assignedToTeamWhere } from '@/lib/team-scope'
import { grantFor } from '@/lib/permissions/can'
import { shapeTask } from '@/lib/permissions/shape'
import { activeFirst, deadlineFirst, listSortOf, orderByOf } from '@/lib/list-sort'
import { nestedTaskPageKeys, type NestedTaskListGroup } from '@/lib/nested-task-list'
import { dayRangeIn, filterTimeZone, periodIn } from '@/lib/services/filter-zone'
import { tasksCompletedIn } from '@/lib/completed-work'
import { placeFilters } from '@/lib/place-filters'
import { titleNamed } from '@/lib/saved-lists'
import { ListService } from '@/lib/services/list.service'
import { redirect } from 'next/navigation'
import { askedPage, pageRedirect } from '@/lib/list-page'

export default async function TasksPage(props: { searchParams: Promise<{ company?: string, page?: string, status?: string, archive?: string, completed?: string, search?: string, employeeId?: string, teamLeaderId?: string, view?: string, dateFrom?: string, dateTo?: string, clientId?: string, locationId?: string, titleNameId?: string, highlight?: string }> }) {
    // Next 15 hands a page its dynamic segments and query string as
    // promises rather than plain objects, so they are awaited here and
    // the rest of the function reads them exactly as it did before.
    const searchParams = await props.searchParams

    const session = await getServerSession(authOptions)
    // Refused as the APIs refuse it: suspended, archived, banned, lapsed or under
    // maintenance, before anything is read (found after PR 139).
    if (!session?.user || accountRefusal(session.user)) return <AccessDenied />
    const { asked, page } = askedPage(searchParams.page)
    const limit = 10
    const skip = (page - 1) * limit
    const userId = (session?.user as any)?.id // Define userId here for all cases
    // The time a task is overdue by, so the page and the browser's first
    // render agree on which are. A Server Component renders once per
    // request, so there's no later render for the clock to disagree with.
    // eslint-disable-next-line react-hooks/purity -- server-rendered once per request
    const now = Date.now()

    let companyId: string | undefined = undefined
    if (searchParams.company) {
        const comp = await prisma.company.findUnique({ where: { name: searchParams.company } })
        if (comp) companyId = comp.id
    }

    // An employee has one view, so a `view` in the query string is ignored for
    // them rather than honoured — the tabs below are a Team Leader's.
    //
    // How far this person sees others' tasks decides everything below: not at
    // all (their own only), their team's, their company's, or — for a Super
    // Admin — every company's.
    const scope = grantFor((session?.user ?? { role: null }) as any, 'tasks.view')
    const userCompanyId = (session?.user as any)?.companyId
    let requestedView = searchParams.view || (scope === null || scope === 'TEAM' ? 'my' : 'active')
    // A notification opens the list with its task picked out: one of the
    // team's, not their own, is on My team's tasks, as Obligations' are
    // (LATER_CHANGES_PLAN.md §7.17, PR 443). A tab asked for is kept.
    if (scope === 'TEAM' && !searchParams.view && searchParams.highlight && userCompanyId) {
        const teams: any = { id: searchParams.highlight, companyId: userCompanyId }
        and(teams, assignedToReportsWhere(userId))
        and(teams, { NOT: { assignees: { some: { id: userId } } } })
        if (await (prisma.task as any).count({ where: teams }) > 0) requestedView = 'active'
    }
    const view = scope === null ? 'my' : requestedView
    const whereClause: any = {}

    if (scope === null) {
        // An employee sees their own tasks and nothing else. The second view —
        // the company's other work in flight — is a Team Leader's, and it used
        // to answer here too: `?view=active` returned every colleague's open
        // task, with the whole row serialised into the page. `memberCosts` is a
        // per-person money map, so the payload carried what each of their
        // colleagues is paid per task, whether or not the screen drew it.
        //
        // Not gated on `view` at all, deliberately. Hiding the tab is a change
        // to the UI; this is the rule, and it holds for a typed URL, a
        // bookmarked one, or anything else that reaches this page.
        whereClause.companyId = userCompanyId
        and(whereClause, { assignees: { some: { id: userId } } })
    } else if (scope === 'TEAM') {
        whereClause.companyId = userCompanyId
        if (view === 'my') {
            and(whereClause, { assignees: { some: { id: userId } } })
        } else if (view === 'team') {
            // The team's tasks with the leader's own among them: what the
            // dashboard counts for a Team Leader, so its numbers' links land
            // on the tasks they counted. It has no tab of its own here.
            and(whereClause, assignedToTeamWhere(userId))
        } else {
            // The team's work in flight. This used to read `none: { id: me }`
            // — everything in the company that was not the leader's own —
            // which grew with the company and had nothing to do with a team.
            and(whereClause, assignedToReportsWhere(userId))
        }
    } else if (scope === 'COMPANY') {
        // An Admin still sees all company tasks
        if (!userCompanyId) return <TasksClient tasks={[]} total={0} page={1} totalPages={0} currentUserId={userId} view={view} now={now} />
        whereClause.companyId = userCompanyId
        // A number on Home that counted their team's tasks alone opens those
        // (LATER_CHANGES_PLAN.md §7.74), with a filter that says so. Narrowing only.
        if (searchParams.view === 'team') and(whereClause, assignedToTeamWhere(userId))
    } else {
        // Super Admin can filter by company or see everything
        if (companyId) {
            whereClause.companyId = companyId
        }
    }

    // Expanding a match shows the group members in this view's access scope.
    const memberScope: Prisma.TaskWhereInput = { ...whereClause }

    // Apply Filters from searchParams
    if (searchParams.search) {
        whereClause.title = { contains: searchParams.search, mode: 'insensitive' }
    }
    if (searchParams.teamLeaderId) {
        // Same rule as the API's: at least one assignee on that team, and
        // `and` so it narrows whatever scope is already in place rather than
        // replacing it.
        and(whereClause, searchParams.teamLeaderId === 'unassigned'
            ? { assignees: { some: { teamLeaderId: null } } }
            : { assignees: { some: { teamLeaderId: searchParams.teamLeaderId } } })
    }
    if (searchParams.employeeId) {
        // `and`, not assignment. This line used to be
        // `whereClause.assignees = ...`, which replaced the scope set above
        // rather than narrowing it — so an employee reached any colleague's
        // tasks with ?employeeId= in the URL, and a team leader would have
        // reached any other team's. That is F-03 exactly, which was fixed once
        // in buildTaskWhereClause while this copy of the logic kept the bug.
        and(whereClause, { assignees: { some: { id: searchParams.employeeId } } })
    }

    // Its client, or none, and where it's done (CLIENTS_PLAN.md §3).
    for (const narrower of placeFilters(searchParams.clientId, searchParams.locationId)) and(whereClause, narrower)
    // Picked as a saved title, or typed the same, in the company in view (§5.9).
    if (searchParams.titleNameId) {
        and(whereClause, titleNamed(await ListService.filterName('TASK_TITLE', searchParams.titleNameId, scope === 'ALL' ? companyId ?? null : userCompanyId ?? null)))
    }

    const { dateFrom, dateTo } = searchParams as any
    // Days where the company is, not on the server's clock.
    const updatedAt = await dayRangeIn(dateFrom, dateTo, whereClause.companyId)
    if (updatedAt) whereClause.updatedAt = updatedAt

    // Due in a period by the date that counts, as the month's report counts what's still late (§7.73).
    const due = await periodIn((searchParams as any).due, whereClause.companyId)
    if (due) and(whereClause, countingWithin(due.gte, due.lt))
    // What waits for their own decision, as Home counts it (§7.74): their team's alone where the list is. Not
    // for someone who sees only their own, whose list has nothing they may decide.
    if ((searchParams as any)[TO_DECIDE] && scope !== null) {
        const self = session.user as any
        and(whereClause, tasksToDecide(searchParams.view === 'team' ? seenAt(self, 'TEAM') : self, self))
    }

    // Everything the filters above find, in the list and the archive alike.
    const found: Prisma.TaskWhereInput = { ...whereClause }
    // The list, or its archive (UI_PLAN.md §4.9), unless what's picked says which itself.
    const archive = showsArchive(searchParams)
    const completed = await periodIn(searchParams.completed, whereClause.companyId)
    // By the same clock the rows are marked by.
    if (searchParams.status === OVERDUE) and(whereClause, overdueWork(new Date(now)))
    // What Home's My work this week shows, which opened it (LATER_CHANGES_PLAN.md §7.74), by the company's own days.
    else if (isDueWeek(searchParams.status)) and(whereClause, dueWeekTasks(searchParams.status, new Date(now), await filterTimeZone(whereClause.companyId)))
    // F-13: Task.status is a Postgres enum now — an invalid value would
    // make Postgres reject the whole query instead of the harmless
    // zero-match a plain String column gave a garbage filter value.
    else if (searchParams.status) and(whereClause, tasksWithStatus(searchParams.status) ?? { id: { in: [] } })
    // Both, as a number that counted both opened it, with a filter that says so.
    else if (!completed && searchParams.archive !== WITH_ARCHIVE) and(whereClause, tasksIn(archive))
    // Completed in a period (LATER_CHANGES_PLAN.md §7.73).
    if (completed) and(whereClause, tasksCompletedIn(completed))

    // The rating setting a task's status is shown by.
    const company = { select: { taskRatingOptional: true } }
    // What the list shows, and nothing else of the row.
    const shown = {
        id: true, title: true, status: true, deadline: true, extendedTo: true,
        nestedUnderTaskId: true, nestedFinishedAt: true, companyId: true,
        _count: { select: { nestedTasks: true } },
        createdAt: true, updatedAt: true, completedUnratedAt: true, company, lastStatusUpdateBy: true, memberCosts: true,
        // Each name in Arabic too, for the page's language (PR 413).
        assignees: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        creator: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        // Where it's done, the line under its title (DESIGN.md §5.4):
        // its location as it is now, or, from before locations, the
        // text it was given.
        client: { select: { name: true, nameAr: true } },
        place: { select: { name: true, client: { select: { name: true, nameAr: true } } } },
        location: true,
    }
    // Sort the matching tasks first, then page by group. A child matching a
    // filter can surface the group without taking a second slot.
    const sort = listSortOf((searchParams as any).sortBy, (searchParams as any).sortOrder, archive)
    const keys = (await prisma.task.findMany({
        where: whereClause,
        select: { id: true, nestedUnderTaskId: true, status: true, completedUnratedAt: true, company, updatedAt: true, deadline: true, extendedTo: true },
        orderBy: sort === 'createdAt_asc' || sort === 'createdAt_desc' ? orderByOf(sort) : undefined,
    })).map(key => ({ ...key, status: shownStatus(key, key.company?.taskRatingOptional) }))
    const ordered = sort === 'smart_asc' ? activeFirst(keys)
        : sort === 'deadline_asc' || sort === 'deadline_desc' ? deadlineFirst(keys, sort === 'deadline_asc' ? 'asc' : 'desc')
        : keys
    const { pageKeys, total: cards } = nestedTaskPageKeys(ordered, skip, limit)
    const totalPages = Math.ceil(cards / limit)
    // A page past the last, as when its last task is deleted, goes to the last there is now.
    const elsewhere = pageRedirect('/dashboard/tasks', searchParams, asked, totalPages)
    if (elsewhere) redirect(elsewhere)
    // With nothing here, how many the other view has, whatever their status: a search says so, and an empty list where the rest is.
    const inOtherView = keys.length === 0
        ? await prisma.task.count({ where: { AND: [found, tasksIn(!archive)] } })
        : 0

    // Each task as this viewer may see it: someone without tasks.view — an
    // employee — gets only their own line of what each assignee is paid.
    // memberCosts used to be serialised whole, so on a shared task any one
    // assignee could read the others' rates out of the page source.
    const viewer = (session?.user ?? { role: null }) as any
    function visibleMemberCosts(raw: any) {
        return shapeTask(viewer, { memberCosts: raw }).memberCosts
    }

    const [tasks, members] = pageKeys.length ? await Promise.all([
        prisma.task.findMany({
            where: { AND: [whereClause, { id: { in: pageKeys.map(task => task.id) } }] },
            select: shown,
        }),
        prisma.task.findMany({
            where: { AND: [memberScope, { OR: [
                { id: { in: pageKeys.flatMap(task => task.nestedUnderTaskId ? [task.nestedUnderTaskId] : []) } },
                { nestedUnderTaskId: { in: pageKeys.map(task => task.nestedUnderTaskId ?? task.id) } },
            ] }] },
            select: { id: true, title: true, status: true, completedUnratedAt: true, company, companyId: true, createdAt: true, nestedFinishedAt: true,
                nestedUnderTaskId: true, assignees: shown.assignees },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
    ]) : [[], []]
    const taskById = new Map(tasks.map(task => [task.id, task]))
    const originalById = new Map(members.filter(task => !task.nestedUnderTaskId).map(task => [task.id, task]))
    const membersByOriginal = Map.groupBy(members.filter(task => task.nestedUnderTaskId), task => task.nestedUnderTaskId)
    const serializedTasks = pageKeys.flatMap(({ id }) => {
        const task = taskById.get(id)
        if (!task) return []
        const { nestedUnderTaskId, nestedFinishedAt, companyId, company, _count, ...row } = task
        const groupId = nestedUnderTaskId ?? id
        const parent = nestedUnderTaskId ? originalById.get(nestedUnderTaskId) : task
        const original = parent?.companyId === companyId ? parent : undefined
        const children = (membersByOriginal.get(groupId) ?? []).filter(member => member.companyId === companyId)
        // As on the detail page, the original can indicate it is grouped.
        // Only the visible members contribute to the displayed counts.
        const group: NestedTaskListGroup | undefined = nestedUnderTaskId || _count.nestedTasks ? {
            original: original ? { id: original.id, title: original.title, createdAt: original.createdAt, finishedAt: nestedUnderTaskId ? original.nestedFinishedAt : nestedFinishedAt } : null,
            members: [...(original ? [original] : []), ...children].map(member => ({ id: member.id, title: member.title, status: shownStatus(member, member.company?.taskRatingOptional), assignees: member.assignees })),
        } : undefined
        return [{
            ...row,
            status: shownStatus(task, company?.taskRatingOptional),
            memberCosts: visibleMemberCosts(task.memberCosts),
            group,
        }]
    })

    return (
        <TasksClient
            tasks={serializedTasks}
            // The tasks found, each in a group too, as the number that opened the list counts them.
            total={keys.length}
            inOtherView={inOtherView}
            page={page}
            totalPages={totalPages}
            currentUserId={userId}
            view={view}
            now={now}
        />
    )
}
