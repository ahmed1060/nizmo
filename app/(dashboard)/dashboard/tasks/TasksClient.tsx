'use client'

import { countingDeadline, isOverdue } from '@/lib/deadline-extension'
import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CircleHalfIcon, ClipboardTextIcon, CoinsIcon, MapPinIcon, PlusIcon, SortAscendingIcon, UserCheckIcon, UserIcon, UsersThreeIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { isFilterPeriod } from '@/lib/appraisal-period'
import { TO_DECIDE } from '@/lib/work-lists'
import { useModules } from '@/lib/useModules'
import { useCan } from '@/lib/useCan'
import { countOf } from '@/lib/plural'
import { placeLine } from '@/lib/task-place'
import { personName, type PersonNames } from '@/lib/names'
import type { ClientName } from '@/lib/client-list'
import { useFadingHighlight } from '@/lib/useFadingHighlight'
import type { TranslationKey } from '@/lib/translations'
import { decidedByName } from '@/lib/decided-by'
import SafeDate from '@/components/SafeDate'
import DateRangePicker from '@/components/DateRangePicker'
import { usePlaceFilters } from '@/components/locations/usePlaceFilters'
import { useNameFilter } from '@/components/lists/useNameFilter'
import ExtraFilterSelects from '@/components/filters/ExtraFilterSelects'
import { PeriodSelect } from '@/components/filters/PeriodSelect'
import { pickExtra, teamFilter, toDecideFilter, withArchiveFilter } from '@/components/filters/extra-filters'
import { withChanges } from '@/components/filters/address'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import { useEmployeeOptions } from '@/components/filters/useEmployeeOptions'
import { useLive } from '@/components/LiveUpdates'
import { LIST_SORTS, listSortOf, sortsIn, type ListSort } from '@/lib/list-sort'
import { archiveAt, WITH_ARCHIVE } from '@/lib/work-archive'
import { ArchiveButton, ArchiveSubtitle, EmptyView, useStatusOptions } from '@/components/work/Archive'
import { useArrivals } from '@/components/useArrivals'
import type { NestedTaskListGroup } from '@/lib/nested-task-list'
import NestedTaskListCard from './NestedTaskListCard'
import {
    Button, ButtonLink, DataList, DueDate, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, Person,
    SearchInput, SearchSelect, Select, StatusBadge, TabLinks, taskStatusTone, visibleRow, type Column,
} from '@/components/ui'

type Named = PersonNames

/** A task as the list shows it (the page selects these). */
type TaskRow = {
    id: string
    title: string
    status: string
    completedUnratedAt?: Date | string | null
    deadline: string | Date
    /** Its extension, once extended: the date that counts (§7.34, 34a-2). */
    extendedTo?: string | Date | null
    createdAt: string | Date
    updatedAt: string | Date
    /** Who approved, completed or rejected it. */
    lastStatusUpdateBy?: string | null
    /** What each assignee is paid for it; only their own line for someone who sees only their own tasks. */
    memberCosts?: Record<string, number> | string | null
    assignees: ({ id: string } & Named)[]
    creator?: Named | null
    client?: ClientName | null
    place?: { name: string; client?: ClientName | null } | null
    location?: string | null
    group?: NestedTaskListGroup
}

interface TasksClientProps {
    tasks: TaskRow[]
    total: number
    /** With nothing here: how many the list has while the archive shows, or the archive while the list does. */
    inOtherView?: number
    page: number
    totalPages: number
    currentUserId: string
    view: string
    /** The server's clock, which a task is overdue by. */
    now: number
}

const rowKey = (task: TaskRow) => task.group?.members[0]?.id ?? task.id
/** Statuses a task is still being worked on in. */
const OPEN = ['PENDING', 'IN_PROGRESS']

/**
 * The Tasks list (DESIGN.md §5.4): the tasks this person sees, a table on
 * computers and cards on phones. Its filters, order and page are in the
 * address, which the server reads, so a filtered list can be shared.
 */
export default function TasksClient({ tasks, total, inOtherView = 0, page, totalPages, currentUserId, view, now }: TasksClientProps) {
    const { t, locale } = useLanguage()
    const modules = useModules()
    // From the role the page passed down, so the first paint is complete. A
    // team-wide reach is a Team Leader's two tabs; none is an employee's one.
    const { can, scope } = useCan()
    const reach = scope('tasks.view')
    // Someone who sees only their own tasks has nobody else's to filter by.
    const ownTasksOnly = reach === null

    // A task assigned, changed or done elsewhere appears as it is, with the
    // filters and the page kept (REALTIME_PLAN.md, DESIGN.md §8).
    const router = useRouter()
    useLive('tasks', () => router.refresh())

    const { picked, go } = useListAddress('/dashboard/tasks')
    const filters = {
        employeeId: picked.get('employeeId') || '',
        status: picked.get('status') || '',
        dateFrom: picked.get('dateFrom') || '',
        dateTo: picked.get('dateTo') || '',
        completed: picked.get('completed') || '',
        // The month a company report's late work was due in (§7.73).
        due: isFilterPeriod(picked.get('due')) ? picked.get('due') as string : '',
        search: picked.get('search') || '',
        clientId: picked.get('clientId') || '',
        locationId: picked.get('locationId') || '',
        titleNameId: picked.get('titleNameId') || '',
    }
    // The archive in place of the list (UI_PLAN.md §4.9): what each shows is
    // kept in the address, and a status or a period only the archive has opens it.
    const archive = archiveAt(picked)
    const stay = { archive: archive ? '1' : '' }
    const switchView = () => go({ archive: archive ? '' : '1', status: '', completed: '' })
    const statusOptions = useStatusOptions(archive, filters.status, { groups: true })
    // Its client, or none, and where it's done (CLIENTS_PLAN.md §3); a saved
    // title, picked as it or typed the same (§5.9).
    const placeFilters = usePlaceFilters({ clientId: filters.clientId, locationId: filters.locationId })
    const titleFilter = useNameFilter('TASK_TITLE', 'titleNameId', filters.titleNameId)
    // Their team's alone, opened from a number on Home that counted those (§7.74).
    const whose = teamFilter(reach === 'COMPANY' && picked.get('view') === 'team' ? 'team' : null, t('tasks_tabs_label'), t('all_employees'), t('tasks_tab_team'))
    // What waits for their own decision alone, opened from the number on Home that counted it (§7.74).
    const toDecide = toDecideFilter(!ownTasksOnly && !!picked.get(TO_DECIDE), t('list_to_decide_label'), t('list_to_decide_all'), t('list_to_decide'))
    // The archive with the list, opened from the Super Admin's count of every task (§7.74).
    const both = withArchiveFilter(!filters.status && !archive && picked.get('archive') === WITH_ARCHIVE, t('work_archive'), t('list_archive_left_out'), t('list_archive_too'))
    const extraFilters = [...whose, ...toDecide, ...both, ...placeFilters, ...titleFilter]
    const employeeOptions = useEmployeeOptions(!ownTasksOnly)
    const { query, setQuery, clear } = useSearchField(filters.search, go)

    const pickFilter = (key: string, value: string) => {
        const values = Object.fromEntries(extraFilters.map(f => [f.key, f.value]))
        go(pickExtra(extraFilters, values, key, value))
    }
    const filtersOn = ownTasksOnly ? (filters.status ? 1 : 0) + (filters.due ? 1 : 0) : (filters.employeeId ? 1 : 0) + (filters.status ? 1 : 0) + (filters.dateFrom || filters.dateTo ? 1 : 0) + (filters.completed ? 1 : 0) + (filters.due ? 1 : 0) + extraFilters.filter(f => f.value).length
    // The tab stays: it's whose tasks, not a filter.
    const resetFilters = () => {
        clear()
        go({ employeeId: '', status: '', dateFrom: '', dateTo: '', completed: '', due: '', search: '', clientId: '', locationId: '', titleNameId: '', sortBy: '', sortOrder: '', ...stay, [TO_DECIDE]: '', ...(whose.length ? { view: '' } : {}) })
    }

    // Ordered by the server, across the whole list, not the page shown (LATER_CHANGES_PLAN.md §7.33, 33c-3).
    const sortKey: ListSort = listSortOf(picked.get('sortBy'), picked.get('sortOrder'), archive)
    const sorted = tasks
    // What someone else assigned, changed or did is shown for a moment
    // (DESIGN.md §8; REALTIME_PLAN.md, part 5). Nothing on this list changes
    // a task: the person's own changes are made on its page, and the list
    // is drawn afresh as they come back to it.
    const arrivals = useArrivals('tasks', sorted, rowKey)

    // The task a notification opened, brought into view while it's on the
    // page shown. The list has it twice, as a table row and as a phone card,
    // so it's the one showing at this width.
    const highlightId = picked.get('highlight')
    const highlighted = useFadingHighlight(highlightId, 6000)
    const highlightedTask = highlightId && tasks.find(task => task.id === highlightId || task.group?.members.some(member => member.id === highlightId))
    const highlightedRow = highlightedTask ? rowKey(highlightedTask) : null
    useEffect(() => {
        if (!highlightedRow) return
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        visibleRow(highlightedRow)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    }, [highlightId, highlightedRow])

    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const overdue = (task: TaskRow) => isOverdue(task, now)
    const mine = (task: TaskRow) => task.assignees.some(a => a.id === currentUserId)
    // What they're paid for a task they share with others.
    const myCost = (task: TaskRow) => {
        if (task.assignees.length < 2) return 0
        const costs = typeof task.memberCosts === 'string' ? JSON.parse(task.memberCosts) : task.memberCosts
        return Number(costs?.[currentUserId] ?? 0)
    }

    // Their own tasks say who gave them; anyone else's, who they're for. A
    // Team Leader's first tab is their own; nobody else's list has a view.
    const ownList = ownTasksOnly || (reach === 'TEAM' && view === 'my')
    const whoHeader = ownList ? t('assigned_by') : t('assignees_label')
    // In the page's language, or the one they have (PR 413).
    const fullName = (p: Named) => personName(p, locale)
    const whoNames = (task: TaskRow) => ownList
        ? [task.creator ? fullName(task.creator) : t('role_super_admin')]
        : task.assignees.map(fullName)
    const who = (task: TaskRow) => <Person names={whoNames(task)} moreLabel={n => `+${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}`} />

    const title = (task: TaskRow) => <Link href={`/dashboard/tasks/${task.id}`} prefetch={false} className="ui-item-link"><bdi>{task.title}</bdi></Link>
    const badge = (task: TaskRow) => <>
        <StatusBadge tone={taskStatusTone(task.status)}>{t(`status_${task.status.toLowerCase()}` as TranslationKey)}</StatusBadge>
        {task.completedUnratedAt && task.status === 'COMPLETED' && <StatusBadge tone="neutral">{t('rating_not_rated_yet')}</StatusBadge>}
    </>
    // Who approved, completed or rejected it.
    const decidedBy = (task: TaskRow) => ['APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(task.status) && task.lastStatusUpdateBy
        ? t('list_status_by').replace('{name}', decidedByName(task.lastStatusUpdateBy, locale))
        : null
    const due = (task: TaskRow) => <DueDate overdue={overdue(task)}><SafeDate date={countingDeadline(task)} locale={locale} format="short" /></DueDate>
    // What's next for whoever it's for: starting it, going on with it.
    const action = (task: TaskRow) => {
        const label = !mine(task) ? t('view_task') : task.status === 'PENDING' ? t('start_task') : task.status === 'IN_PROGRESS' ? t('continue_task') : t('open_task')
        const next = mine(task) && OPEN.includes(task.status)
        return <ButtonLink href={`/dashboard/tasks/${task.id}`} prefetch={false} size="sm" variant={next ? 'primary' : 'secondary'} aria-label={`${label}: ${task.title}`}>{label}</ButtonLink>
    }

    const columns: Column<TaskRow>[] = [
        { key: 'task', header: t('tasks_col_task'), cell: task => <ItemTitle title={title(task)} detail={placeLine(task, locale) || undefined} detailIcon={MapPinIcon} /> },
        {
            key: 'who', header: whoHeader, cell: task => (
                <>
                    {who(task)}
                    {myCost(task) > 0 && <div className="ui-item-detail ui-nowrap">{t('tasks_my_cost')}: <span className="ui-num">{money(myCost(task))}</span></div>}
                </>
            ),
        },
        { key: 'deadline', header: t('deadline_label'), cell: due },
        {
            key: 'status', header: t('status_label'), cell: task => (
                <>
                    {badge(task)}
                    {decidedBy(task) && <div className="ui-item-detail"><bdi>{decidedBy(task)}</bdi></div>}
                </>
            ),
        },
        { key: 'action', header: t('actions_label'), hideHeader: true, align: 'end', cell: action },
    ]

    // What's looked for is in the other view: by a search, or by filters both views have.
    const searched = !!filters.search || (filtersOn > 0 && !filters.status && !filters.completed)
    const otherView = <EmptyView archive={archive} icon={ClipboardTextIcon} searched={searched} inOtherView={inOtherView} onOther={switchView} />
    const empty = searched && inOtherView > 0 ? otherView
        : filtersOn > 0 || filters.search
            ? <EmptyState icon={ClipboardTextIcon} title={t('tasks_empty_filters')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
        : inOtherView > 0 || archive ? otherView
        // A team leader with nobody assigned to them sees an empty screen
        // that is entirely correct, and looks exactly like a broken one. It
        // says why, and who can fix it: the leader can't assign their own team.
        : reach === 'TEAM' && view !== 'my'
            ? <EmptyState icon={UsersThreeIcon} title={t('team_empty_title')} detail={t('team_empty_body')} />
            : <EmptyState icon={ClipboardTextIcon} title={t('tasks_empty')} />

    // Their own tasks or their team's, keeping the filters.
    const tabHref = (to: string) => `/dashboard/tasks?${withChanges(picked.toString(), { view: to })}`

    // Someone who sees only their own has it only while a link on Home put it on (§7.74), to say so and be cleared.
    const statusFilter = (
        <Field label={t('status_label')} hideLabel>{p => (
            <Select {...p} icon={CircleHalfIcon} value={filters.status} onChange={e => go({ status: e.target.value, ...stay })}
                options={statusOptions} />
        )}</Field>
    )

    // Here only while a link put it on, to say so and be cleared.
    const dueFilter = filters.due && <PeriodSelect about={t('due_when')} value={filters.due} onChange={due => go({ due })} />

    return (
        <Page>
            <PageHeader
                title={modules.label('tasks')}
                subtitle={<ArchiveSubtitle archive={archive} list={t('tasks_subtitle')} archived={t('tasks_archive_subtitle')} />}
                action={<>
                    {can('tasks.create') && <ButtonLink href="/dashboard/tasks/new" variant="primary" icon={PlusIcon}>{t('create_new_task')}</ButtonLink>}
                    <ArchiveButton on={archive} onPress={switchView} />
                </>}
            />

            {/* A Team Leader's, not an employee's: the second tab is their
                team's work. The page enforces this regardless of what the
                address asks for; this only stops offering it. */}
            {reach === 'TEAM' && (
                <TabLinks label={t('tasks_tabs_label')} items={[
                    { href: tabHref('my'), label: t('my_tasks'), current: view === 'my' },
                    { href: tabHref('active'), label: t('tasks_tab_team'), current: view === 'active' },
                ]} />
            )}

            <FilterBar
                search={<Field label={t('tasks_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('tasks_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                {ownTasksOnly ? (filters.status || filters.due ? <>{filters.status && statusFilter}{dueFilter}</> : null) : (
                    <>
                        {employeeOptions && (
                            <Field label={t('assignee_label')} hideLabel>{p => (
                                <SearchSelect {...p} icon={UserIcon} value={filters.employeeId} onValueChange={v => go({ employeeId: v })} options={employeeOptions} />
                            )}</Field>
                        )}
                        {statusFilter}
                        <ExtraFilterSelects filters={extraFilters} onPick={pickFilter} />
                        <DateRangePicker hideLabel dateFrom={filters.dateFrom} dateTo={filters.dateTo} onChange={(dateFrom, dateTo) => go({ dateFrom, dateTo })} />
                        {archive && <PeriodSelect about={t('completed_when')} value={filters.completed} onChange={completed => go({ completed, ...stay })} />}
                        {dueFilter}
                        <Field label={t('sort_by')} hideLabel>{p => (
                            <Select {...p} icon={SortAscendingIcon} value={sortKey} onChange={e => { const [by, order] = e.target.value.split('_'); go({ sortBy: by, sortOrder: order }) }}
                                options={sortsIn(archive).map(k => ({ value: k, label: t(LIST_SORTS[k]) }))} />
                        )}</Field>
                    </>
                )}
            </FilterBar>

            <DataList
                caption={modules.label('tasks')}
                columns={columns}
                rows={sorted}
                rowKey={rowKey}
                tone={task => highlighted && highlightedRow === rowKey(task) ? 'selected' : !task.group && overdue(task) ? 'overdue' : undefined}
                arrived={arrivals.arrived}
                wideRow={task => task.group && <NestedTaskListCard group={task.group} hrefId={rowKey(task)} />}
                card={task => task.group ? <NestedTaskListCard group={task.group} hrefId={rowKey(task)} /> : (
                    <ListCard
                        title={title(task)}
                        status={badge(task)}
                        details={[
                            ...(placeLine(task, locale) ? [{ icon: MapPinIcon, text: <bdi>{placeLine(task, locale)}</bdi> }] : []),
                            { icon: UserIcon, text: <span>{whoHeader}: <bdi>{whoNames(task).join(locale === 'ar' ? '، ' : ', ')}</bdi></span> },
                            ...(myCost(task) > 0 ? [{ icon: CoinsIcon, text: <span>{t('tasks_my_cost')}: <span className="ui-num">{money(myCost(task))}</span></span> }] : []),
                            ...(decidedBy(task) ? [{ icon: UserCheckIcon, text: <bdi>{decidedBy(task)}</bdi> }] : []),
                        ]}
                        // What's next is on a phone's card too, where the
                        // table isn't shown (found by Codex on PR 118).
                        foot={<>{due(task)}<span className="ui-row-actions">{action(task)}</span></>}
                    />
                )}
                footer={<Pager page={page} pageCount={totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, total, 'tasks')} />}
                empty={empty}
            />
        </Page>
    )
}
