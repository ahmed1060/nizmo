'use client'

import { useEffect } from 'react'
import { countingDeadline, isOverdue } from '@/lib/deadline-extension'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CircleHalfIcon, ListChecksIcon, PlusIcon, RepeatIcon, SortAscendingIcon, StorefrontIcon, UserCheckIcon, UserIcon, UsersThreeIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { isFilterPeriod } from '@/lib/appraisal-period'
import { TO_DECIDE } from '@/lib/work-lists'
import { personName, type PersonNames } from '@/lib/names'
import { useModules } from '@/lib/useModules'
import { useCan } from '@/lib/useCan'
import { countOf } from '@/lib/plural'
import { RECURRENCE_STYLE } from '@/lib/recurrence'
import { useFadingHighlight } from '@/lib/useFadingHighlight'
import { useLive } from '@/components/LiveUpdates'
import { LIST_SORTS, listSortOf, sortsIn, type ListSort } from '@/lib/list-sort'
import { archiveAt } from '@/lib/work-archive'
import { ArchiveButton, ArchiveSubtitle, EmptyView, useStatusOptions } from '@/components/work/Archive'
import { useArrivals } from '@/components/useArrivals'
import type { TranslationKey } from '@/lib/translations'
import { decidedByName } from '@/lib/decided-by'
import { clientName, type ClientName } from '@/lib/client-list'
import SafeDate from '@/components/SafeDate'
import DateRangePicker from '@/components/DateRangePicker'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import { useEmployeeOptions } from '@/components/filters/useEmployeeOptions'
import { pickExtra, teamFilter, toDecideFilter } from '@/components/filters/extra-filters'
import { withChanges } from '@/components/filters/address'
import ExtraFilterSelects from '@/components/filters/ExtraFilterSelects'
import { PeriodSelect } from '@/components/filters/PeriodSelect'
import { usePlaceFilters } from '@/components/locations/usePlaceFilters'
import {
    Button, ButtonLink, DataList, DueDate, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, Person,
    SearchInput, SearchSelect, Select, StatusBadge, TabLinks, taskStatusTone, visibleRow, type Column,
} from '@/components/ui'

/** An obligation as the list shows it (the page selects these). */
type ObligationRow = {
    id: string
    title: string
    status: string
    completedUnratedAt?: Date | string | null
    deadline: string | Date
    /** Its extension, the date that counts once extended (LATER_CHANGES_PLAN.md §7.34, 34a-1). */
    extendedTo?: string | Date | null
    /** ONE_TIME, DAILY, WEEKLY, MONTHLY or YEARLY. */
    recurrence?: string | null
    createdAt: string | Date
    updatedAt: string | Date
    /** Who approved, completed or rejected it. */
    lastStatusUpdateBy?: string | null
    assignees: ({ id: string } & PersonNames)[]
    /** The client it's done for, in both languages (LATER_CHANGES_PLAN.md §7.7, 7a). */
    client?: ClientName | null
}

interface ObligationsClientProps {
    obligations: ObligationRow[]
    total: number
    /** With nothing here: how many the list has while the archive shows, or the archive while the list does. */
    inOtherView?: number
    page: number
    totalPages: number
    currentUserId: string
    /** A Team Leader's tab: their own, `my`, or their team's, `active` (LATER_CHANGES_PLAN.md §7.16). */
    view?: string
    /** The server's clock, which an obligation is overdue by. */
    now: number
}

/** Statuses an obligation is decided in. */
const DECIDED = ['COMPLETED', 'APPROVED', 'AWAITING_RATING', 'REJECTED']

/**
 * The Obligations list (DESIGN.md §5.4): the obligations this person sees,
 * a table on computers and cards on phones. Its filters, order and page are
 * in the address, which the server reads, so a filtered list can be shared.
 */
export default function ObligationsClient({ obligations, total, inOtherView = 0, page, totalPages, currentUserId, view = 'my', now }: ObligationsClientProps) {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const permissions = useCan()
    // Someone who sees only their own obligations has nobody else's to filter by.
    const ownObligationsOnly = !permissions.can('obligations.view')
    // A team-wide reach is a Team Leader's two tabs, as Tasks has (§7.16, PR 441).
    const teamTabs = permissions.scope('obligations.view') === 'TEAM'

    // An obligation given, changed or decided elsewhere appears as it is, with
    // the tab, filters, order and page kept (REALTIME_PLAN.md, part 7;
    // DESIGN.md §8).
    const router = useRouter()
    useLive('obligations', () => router.refresh())

    const { picked, go } = useListAddress('/dashboard/obligations')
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
    }
    // The archive in place of the list (UI_PLAN.md §4.9): what each shows is
    // kept in the address, and a status or a period only the archive has opens it.
    const archive = archiveAt(picked)
    const stay = { archive: archive ? '1' : '' }
    const switchView = () => go({ archive: archive ? '' : '1', status: '', completed: '' })
    const statusOptions = useStatusOptions(archive, filters.status)
    // Its client, or none, for whoever may see clients (LATER_CHANGES_PLAN.md §7.7, 7a).
    const clientFilter = usePlaceFilters({ clientId: filters.clientId })
    // Their team's alone, opened from a number on Home that counted those (§7.74).
    const whose = teamFilter(permissions.scope('obligations.view') === 'COMPANY' && picked.get('view') === 'active' ? 'active' : null, t('obligations_tabs_label'), t('all_employees'), t('obligations_tab_team'))
    // What waits for their own decision alone, opened from the number on Home that counted it (§7.74).
    const toDecide = toDecideFilter(!ownObligationsOnly && !!picked.get(TO_DECIDE), t('list_to_decide_label'), t('list_to_decide_all'), t('list_to_decide'))
    const extraFilters = [...whose, ...toDecide, ...clientFilter]
    const pickFilter = (key: string, value: string) => go(pickExtra(extraFilters, Object.fromEntries(extraFilters.map(f => [f.key, f.value])), key, value))
    const employeeOptions = useEmployeeOptions(!ownObligationsOnly)
    const { query, setQuery, clear } = useSearchField(filters.search, go)

    const filtersOn = ownObligationsOnly ? (filters.status ? 1 : 0) + (filters.due ? 1 : 0) : (filters.employeeId ? 1 : 0) + (filters.status ? 1 : 0) + (filters.dateFrom || filters.dateTo ? 1 : 0) + (filters.completed ? 1 : 0) + (filters.due ? 1 : 0) + extraFilters.filter(f => f.value).length
    const resetFilters = () => {
        clear()
        go({ employeeId: '', status: '', dateFrom: '', dateTo: '', completed: '', due: '', search: '', clientId: '', sortBy: '', sortOrder: '', ...stay, [TO_DECIDE]: '', ...(whose.length ? { view: '' } : {}) })
    }

    // Ordered by the server, across the whole list, not the page shown (LATER_CHANGES_PLAN.md §7.33, 33c-3).
    const sortKey: ListSort = listSortOf(picked.get('sortBy'), picked.get('sortOrder'), archive)
    const sorted = obligations
    // What someone else gave, changed or decided is shown for a moment
    // (DESIGN.md §8; REALTIME_PLAN.md, parts 5 and 7). Nothing on this list
    // changes an obligation: the person's own changes are made on its page,
    // and the list is drawn afresh as they come back to it.
    const arrivals = useArrivals('obligations', sorted, o => o.id)

    // The obligation a notification opened, brought into view while it's on
    // the page shown. The list has it twice, as a table row and as a phone
    // card, so it's the one showing at this width.
    const highlightId = picked.get('highlight')
    const highlighted = useFadingHighlight(highlightId, 6000)
    const highlightShown = !!highlightId && obligations.some(o => o.id === highlightId)
    useEffect(() => {
        if (!highlightId || !highlightShown) return
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        visibleRow(highlightId)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    }, [highlightId, highlightShown])

    const overdue = (o: ObligationRow) => isOverdue(o, now)
    const mine = (o: ObligationRow) => o.assignees.some(a => a.id === currentUserId)
    // In the page's language, or the one they have (PR 415).
    const names = (o: ObligationRow) => o.assignees.map(a => personName(a, locale))
    const who = (o: ObligationRow) => <Person names={names(o)} moreLabel={n => `+${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}`} />
    // Its client in the page's language, or the one it has.
    const client = (o: ObligationRow) => o.client ? clientName(o.client, locale) : undefined
    // How often it comes round; one from before recurrence has none to say.
    const recurs = (o: ObligationRow) => {
        const style = o.recurrence ? RECURRENCE_STYLE[o.recurrence] : undefined
        return style ? t(style.labelKey as TranslationKey) : undefined
    }

    const title = (o: ObligationRow) => <Link href={`/dashboard/obligations/${o.id}`} prefetch={false} className="ui-item-link"><bdi>{o.title}</bdi></Link>
    const badge = (o: ObligationRow) => <>
        <StatusBadge tone={taskStatusTone(o.status)}>{t(`status_${o.status.toLowerCase()}` as TranslationKey)}</StatusBadge>
        {o.completedUnratedAt && o.status === 'COMPLETED' && <StatusBadge tone="neutral">{t('rating_not_rated_yet')}</StatusBadge>}
    </>
    // Who approved, completed or rejected it.
    const decidedBy = (o: ObligationRow) => DECIDED.includes(o.status) && o.lastStatusUpdateBy
        ? t('list_status_by').replace('{name}', decidedByName(o.lastStatusUpdateBy, locale))
        : null
    const due = (o: ObligationRow) => <DueDate overdue={overdue(o)}><SafeDate date={countingDeadline(o)} locale={locale} format="short" /></DueDate>
    // What's next for whoever it's for: starting it, going on with it.
    const action = (o: ObligationRow) => {
        const label = !mine(o) ? t('view_obligation') : o.status === 'PENDING' ? t('start_obligation') : o.status === 'IN_PROGRESS' ? t('continue_obligation') : t('open_obligation')
        const next = mine(o) && (o.status === 'PENDING' || o.status === 'IN_PROGRESS')
        return <ButtonLink href={`/dashboard/obligations/${o.id}`} prefetch={false} size="sm" variant={next ? 'primary' : 'secondary'} aria-label={`${label}: ${o.title}`}>{label}</ButtonLink>
    }

    const columns: Column<ObligationRow>[] = [
        { key: 'obligation', header: t('obligations_col_obligation'), cell: o => <ItemTitle title={title(o)} details={[...(client(o) ? [{ icon: StorefrontIcon, text: <bdi>{client(o)}</bdi> }] : []), ...(recurs(o) ? [{ icon: RepeatIcon, text: recurs(o) }] : [])]} /> },
        { key: 'who', header: t('assignees_label'), cell: who },
        { key: 'deadline', header: t('deadline_label'), cell: due },
        {
            key: 'status', header: t('status_label'), cell: o => (
                <>
                    {badge(o)}
                    {decidedBy(o) && <div className="ui-item-detail"><bdi>{decidedBy(o)}</bdi></div>}
                </>
            ),
        },
        { key: 'action', header: t('actions_label'), hideHeader: true, align: 'end', cell: action },
    ]

    // What's looked for is in the other view: by a search, or by filters both views have.
    const searched = !!filters.search || (filtersOn > 0 && !filters.status && !filters.completed)
    const otherView = <EmptyView archive={archive} icon={ListChecksIcon} searched={searched} inOtherView={inOtherView} onOther={switchView} />
    const empty = searched && inOtherView > 0 ? otherView
        : filtersOn > 0 || filters.search
            ? <EmptyState icon={ListChecksIcon} title={t('obligations_empty_filters')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
        : inOtherView > 0 || archive ? otherView
        // A Team Leader with nobody on their team sees why, and who can fix
        // it, as on Tasks: the leader can't assign their own team.
        : teamTabs && view === 'active'
            ? <EmptyState icon={UsersThreeIcon} title={t('team_empty_title')} detail={t('team_empty_body')} />
            : <EmptyState icon={ListChecksIcon} title={t('obligations_empty')} />

    // Their own obligations or their team's, keeping the filters.
    const tabHref = (to: string) => `/dashboard/obligations?${withChanges(picked.toString(), { view: to })}`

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
                title={modules.label('obligations')}
                subtitle={<ArchiveSubtitle archive={archive} list={t('obligations_subtitle')} archived={t('obligations_archive_subtitle')} />}
                action={<>
                    {permissions.can('obligations.create') && <ButtonLink href="/dashboard/obligations/new" variant="primary" icon={PlusIcon}>{t('add_obligation')}</ButtonLink>}
                    <ArchiveButton on={archive} onPress={switchView} />
                    {/* What repeats and when next, for whoever adds or edits obligations (LATER_CHANGES_PLAN.md §7.86). */}
                    {(permissions.can('obligations.create') || permissions.can('obligations.edit_details')) && <ButtonLink href="/dashboard/obligations/renewals" icon={RepeatIcon} className="ui-renewals-button">{t('renewals_title')}</ButtonLink>}
                </>}
            />

            {/* A Team Leader's, not an employee's or an Admin's: the second
                tab is their team's. The page holds to this whatever the
                address asks for; this only stops offering it. */}
            {teamTabs && (
                <TabLinks label={t('obligations_tabs_label')} items={[
                    { href: tabHref('my'), label: t('my_obligations'), current: view !== 'active' },
                    { href: tabHref('active'), label: t('obligations_tab_team'), current: view === 'active' },
                ]} />
            )}

            <FilterBar
                search={<Field label={t('obligations_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('obligations_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                {ownObligationsOnly ? (filters.status || filters.due ? <>{filters.status && statusFilter}{dueFilter}</> : null) : (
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
                caption={modules.label('obligations')}
                columns={columns}
                rows={sorted}
                rowKey={o => o.id}
                arrived={arrivals.arrived}
                tone={o => highlighted === o.id ? 'selected' : overdue(o) ? 'overdue' : undefined}
                card={o => (
                    <ListCard
                        title={title(o)}
                        status={badge(o)}
                        details={[
                            ...(client(o) ? [{ icon: StorefrontIcon, text: <bdi>{client(o)}</bdi> }] : []),
                            ...(recurs(o) ? [{ icon: RepeatIcon, text: recurs(o) }] : []),
                            { icon: UserIcon, text: <span>{t('assignees_label')}: <bdi>{names(o).join(locale === 'ar' ? '، ' : ', ')}</bdi></span> },
                            ...(decidedBy(o) ? [{ icon: UserCheckIcon, text: <bdi>{decidedBy(o)}</bdi> }] : []),
                        ]}
                        // What's next is on a phone's card too, where the table isn't shown.
                        foot={<>{due(o)}<span className="ui-row-actions">{action(o)}</span></>}
                    />
                )}
                footer={<Pager page={page} pageCount={totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, total, 'obligations')} />}
                empty={empty}
            />
        </Page>
    )
}
