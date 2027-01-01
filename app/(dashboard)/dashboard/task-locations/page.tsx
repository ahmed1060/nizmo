'use client'

import { useEffect, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import {
    BuildingsIcon, CheckSquareIcon, ClockIcon, CrosshairIcon, DeviceMobileIcon, GlobeIcon, HourglassIcon, MagnifyingGlassIcon, MapPinIcon, WarningCircleIcon,
} from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import DateRangePicker from '@/components/DateRangePicker'
import TaskLocationDetails, { useLocationWords } from '@/components/TaskLocationDetails'
import TaskLocationSwitches from '@/components/TaskLocationSwitches'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import {
    Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, SearchInput, Select, StatusCounts, type Column,
} from '@/components/ui'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn } from '@/lib/company-name'
import { personName } from '@/lib/names'
import { countOf } from '@/lib/plural'
import type { SWRError } from '@/lib/swr-fetcher'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { LOCATION_CHECKS, LOCATION_SHOWS, type ListedLocation, type LocationCheck, type LocationShow, type LocationsListed } from '@/lib/task-location-flags'
import type { TranslationKey } from '@/lib/translations'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useViewer } from '@/lib/useCan'

/**
 * A trial of the signs of a fake location (LATER_CHANGES_PLAN.md §7.83), the
 * Super Admin's alone and for as long as it's tried: each new location sent
 * from a task, from a browser or the app, with a mark for each check beside
 * it, so that each check can be judged on its own. It only watches: nothing
 * here accepts, refuses or changes a location.
 *
 * On the building blocks, as the audit log is: what's picked is in the
 * address, and the company is the top bar's.
 */
const LIMIT = 20
const FILTERS = ['show', 'from', 'search', 'startDate', 'endDate'] as const
const SHOWS: Record<LocationShow, TranslationKey> = {
    repeated: 'tloc_show_repeated', accuracy: 'tloc_show_accuracy', vpn: 'tloc_show_vpn', simulated: 'tloc_show_simulated', app: 'tloc_show_app', none: 'tloc_mark_fine',
}
const CHECKS: Record<LocationCheck, TranslationKey> = {
    repeated: 'tloc_check_repeated', accuracy: 'tloc_check_accuracy', vpn: 'tloc_check_vpn', simulated: 'tloc_check_simulated', app: 'tloc_check_app',
}

export default function TaskLocationsPage() {
    // Who is looking comes from the layout on the first paint, so a Super
    // Admin never sees "Access restricted" while the session loads.
    const viewer = useViewer()
    if (viewer?.role !== 'SUPER_ADMIN') return <AccessDenied superAdmins />
    return <TaskLocations />
}

function TaskLocations() {
    const { t, locale } = useLanguage()
    const { selectedCompanyId } = useCompany()
    const { intl, day, clock, mark } = useLocationWords()
    const { picked, go } = useListAddress('/dashboard/task-locations')
    const filters = Object.fromEntries(FILTERS.map(k => [k, picked.get(k) || ''])) as Record<typeof FILTERS[number], string>
    const show = LOCATION_SHOWS.find(s => s === filters.show) ?? null
    const page = Math.max(1, Number(picked.get('page')) || 1)
    const { query, setQuery, clear } = useSearchField(filters.search, go)
    const [opened, setOpened] = useState<ListedLocation | null>(null)

    const asked = new URLSearchParams({ page: String(page), limit: String(LIMIT) })
    for (const k of FILTERS) if (filters[k]) asked.set(k, filters[k])
    if (selectedCompanyId) asked.set('companyId', selectedCompanyId)
    const listUrl = `/api/admin/task-locations?${asked.toString()}`
    // The rows stay up while the next page loads, never under filters or a company they aren't for.
    const scope = [...FILTERS.map(k => filters[k]), selectedCompanyId ?? ''].join('/')
    // Asked again twice a minute: a new one comes in by itself, and its table sends no live updates.
    const { data, error, isValidating, mutate } = useSWR(scopedKey(listUrl, scope), scopedFetcher, { keepPreviousData: true, refreshInterval: 30_000 })
    const failed = loadFailed(data, error, listUrl)
    const listed: LocationsListed | null = failed ? null : forScope(data, scope)?.data ?? null
    // The counts are of every location in the company, whatever is picked, so they stay up between answers.
    const counted: LocationsListed | null = listed ?? (data?.scope.endsWith(`/${selectedCompanyId ?? ''}`) ? data.body?.data ?? null : null)
    // Past the last page, as by an old link: to the last there is.
    const pastTheEnd = !!listed && listed.data.length === 0 && listed.totalPages > 0 && page > listed.totalPages
    useEffect(() => {
        if (pastTheEnd) go({ page: String(listed.totalPages) })
    }, [pastTheEnd, listed?.totalPages, go])
    // The one open follows the list as it's asked again: opened before its checks were done, it said no data until it was closed (Codex on PR 679).
    const openedNow = opened ? listed?.data.find(l => l.id === opened.id) : undefined
    useAdjustOnChange([openedNow], () => { if (openedNow) setOpened(openedNow) })
    useAdjustOnChange([selectedCompanyId], () => { if (page !== 1) go({ page: '1' }) })

    const filtersOn = (filters.from ? 1 : 0) + (filters.startDate || filters.endDate ? 1 : 0)
    const filtered = filtersOn > 0 || !!filters.search || !!show
    const reset = () => {
        clear()
        go(Object.fromEntries(FILTERS.map(k => [k, ''])))
    }

    const nameOf = (l: ListedLocation) => personName(l.user, locale)
    // Said where the list is every company's; the top bar says it otherwise.
    const company = (l: ListedLocation) => selectedCompanyId ? [] : [{ icon: BuildingsIcon, text: <bdi>{companyNameIn(locale, l.company)}</bdi> }]
    const place = (l: ListedLocation) => <bdi>{l.place ?? t('tloc_mark_no_data')}</bdi>
    const task = (l: ListedLocation) => ({ icon: CheckSquareIcon, text: <bdi>{l.task.title}</bdi> })
    const source = (l: ListedLocation) => l.platform ? { icon: DeviceMobileIcon, text: t('tloc_from_app') } : { icon: GlobeIcon, text: t('tloc_from_browser') }
    const open = (l: ListedLocation) => <Button size="sm" aria-label={`${t('details')}: ${nameOf(l)}${t('list_separator')}${clock(l.sentAt)}`} onClick={() => setOpened(l)}>{t('details')}</Button>

    const columns: Column<ListedLocation>[] = [
        { key: 'employee', header: t('tloc_employee'), cell: l => <ItemTitle title={<span className="ui-nowrap">{nameOf(l)}</span>} details={company(l)} /> },
        { key: 'place', header: t('tloc_place'), cell: l => <ItemTitle title={place(l)} details={[task(l)]} /> },
        { key: 'sent', header: t('tloc_sent'), cell: l => <ItemTitle title={<span className="ui-nowrap">{day(l.sentAt)}</span>} detail={clock(l.sentAt)} details={[source(l)]} /> },
        ...LOCATION_CHECKS.map(check => ({ key: check, header: t(CHECKS[check]), cell: (l: ListedLocation) => mark(check, l) })),
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell: open },
    ]

    let list: ReactNode
    if (!listed || pastTheEnd) {
        list = failed ? (
            <div className="ui-panel">
                <EmptyState icon={WarningCircleIcon} title={t('tloc_load_failed')} detail={(error as SWRError).info?.error}
                    action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
            </div>
        ) : (
            <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
        )
    } else {
        list = (
            <DataList
                caption={t('tloc_title')}
                columns={columns}
                rows={listed.data}
                rowKey={l => l.id}
                empty={listed.none
                    ? <EmptyState icon={CrosshairIcon} title={t('tloc_none')} detail={t('tloc_none_hint')} />
                    : <EmptyState icon={MagnifyingGlassIcon} title={t('tloc_none_match')} />}
                card={l => (
                    <ListCard
                        title={nameOf(l)}
                        details={[
                            ...company(l),
                            { icon: MapPinIcon, text: place(l) },
                            task(l),
                            { icon: ClockIcon, text: <span>{day(l.sentAt)}{t('list_separator')}{clock(l.sentAt)}</span> },
                            source(l),
                        ]}
                        foot={<>
                            <dl className="ui-location-checks">{LOCATION_CHECKS.map(check => <div key={check}><dt>{t(CHECKS[check])}</dt><dd>{mark(check, l)}</dd></div>)}</dl>
                            {open(l)}
                        </>}
                    />
                )}
                footer={<Pager page={page} pageCount={listed.totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, listed.total, 'locations')} />}
            />
        )
    }

    return (
        <Page>
            <PageHeader title={t('tloc_title')} subtitle={t('tloc_hint')} />
            {/* Nothing to narrow until there's a location. */}
            {!counted?.none && <>
                {counted && (
                    <StatusCounts
                        label={t('tloc_shows')}
                        items={LOCATION_SHOWS.map(s => ({ key: s, word: t(SHOWS[s]), tone: s === 'none' ? 'good' as const : 'problem' as const, count: counted.counts[s].toLocaleString(intl) }))}
                        pressed={show}
                        onPress={next => go({ show: next ?? '' })}
                        showing={show ? t('tloc_showing').replace('{sign}', t(SHOWS[show])) : ''}
                        showEveryone={t('view_all')}
                    />
                )}
                <FilterBar
                    search={<Field label={t('tloc_search')} hideLabel>{p => (
                        <SearchInput {...p} name="search" autoComplete="off" placeholder={t('tloc_search')} value={query} onChange={e => setQuery(e.target.value)} />
                    )}</Field>}
                    activeCount={filtersOn}
                    onReset={filtered || query ? reset : undefined}
                >
                    <Field label={t('tloc_source')} hideLabel>{p => (
                        <Select {...p} name="from" value={filters.from} onChange={e => go({ from: e.target.value })}
                            options={[{ value: '', label: t('tloc_any_source') }, { value: 'app', label: t('tloc_source_app') }, { value: 'browser', label: t('tloc_source_browser') }]} />
                    )}</Field>
                    <DateRangePicker hideLabel dateFrom={filters.startDate} dateTo={filters.endDate} onChange={(startDate, endDate) => go({ startDate, endDate })} />
                </FilterBar>
            </>}
            {list}
            <TaskLocationSwitches />
            <TaskLocationDetails location={opened} onClose={() => setOpened(null)} />
        </Page>
    )
}
