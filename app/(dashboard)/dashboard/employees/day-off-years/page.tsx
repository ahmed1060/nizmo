'use client'

import { useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { CalendarBlankIcon, CircleHalfIcon, HourglassIcon, UmbrellaIcon, WalletIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import AccessDenied from '@/components/AccessDenied'
import { CarryMany, CarryOne, UndoCarry, yearText, type CarryPerson } from '@/components/leave/CarryDayOff'
import {
    Avatar, Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, pageInRange,
    SearchInput, Select, SelectionBar, StatusBadge, type Column,
} from '@/components/ui'
import { useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import { CARRY_AT_ONCE_MAX, isDayOffYearShow, type DayOffYearList, type DayOffYearPerson, type DayOffYearShow } from '@/lib/day-off-carry'
import { useFeatures } from '@/lib/features/useFeatures'
import { personName } from '@/lib/names'
import { STATUS_WORD } from '@/lib/person-status'
import { countOf } from '@/lib/plural'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCan, useViewer } from '@/lib/useCan'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useModules } from '@/lib/useModules'

/**
 * Each closed year's day off credit, everyone's on one list
 * (LATER_CHANGES_PLAN.md §7.82): what they had, what was taken from the credit
 * and from salary, and what was left. Whoever may adjust leave balances
 * carries what's left of the last year into this one from here, for one
 * person or for those ticked, and takes it back. It was on each person's own
 * history alone, one at a time.
 */
export default function DayOffYearsPage() {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const viewer = useViewer()
    const { can } = useCan()
    const features = useFeatures()
    const { selectedCompanyId } = useCompany()
    const opens = !!viewer && can('dayoff.view')

    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    const [page, setPage] = useAddressPage()
    const { query, setQuery, search, clearSearch } = useAddressSearch('search', setPage)
    const [yearAsked, setYearAsked] = useAddressState<string>('year', '', raw => /^\d{4}$/.test(raw))
    const [show, setShow] = useAddressState<DayOffYearShow | ''>('show', '', isDayOffYearShow)
    // Those ticked, on any page of the list: their figures as they were shown, which the server checks again.
    const [picked, setPicked] = useState<Map<string, CarryPerson>>(new Map())
    const [open, setOpen] = useState<{ does: 'carry' | 'undo'; person: CarryPerson } | { does: 'many' } | null>(null)

    const params = new URLSearchParams({ page: String(page), limit: '20', lang: locale })
    if (selectedCompanyId) params.set('companyId', selectedCompanyId)
    if (yearAsked) params.set('year', yearAsked)
    if (show) params.set('show', show)
    if (search) params.set('search', search)
    const listUrl = opens ? `/api/day-off-years?${params}` : null
    const { data: scoped, error, isValidating, mutate } = useSWR(scopedKey(listUrl, selectedCompanyId), scopedFetcher, { keepPreviousData: true })
    const result = forScope(scoped, selectedCompanyId)
    const failed = loadFailed(scoped, error, listUrl)
    const list: DayOffYearList | undefined = failed ? undefined : result?.data
    const people = list?.people ?? []
    const year = list?.year ?? null

    const clear = () => setPicked(new Map())
    useCompanyChange(selectedCompanyId, () => { setPage(1); setYearAsked(''); clear() })
    useAdjustOnChange([list?.totalPages], () => setPage(p => pageInRange(p, list?.totalPages ?? 0)))

    // Once it's known who's looking, so nobody sees "access denied" on the way in.
    if (viewer && !can('dayoff.view')) return <AccessDenied />

    const days = (n: number) => countOf(t, locale, n, 'days')
    const text = (n: number) => yearText(locale, n)
    const next = year === null ? '' : text(year + 1)
    const nameOf = (p: DayOffYearPerson) => personName(p, locale)
    const carrying = (p: DayOffYearPerson): CarryPerson => ({ id: p.id, name: nameOf(p), left: p.left, now: p.now, carried: p.carried })
    const resetFilters = () => { clearSearch(); setShow(''); setPage(1) }
    const carries = people.some(p => p.action) || picked.size > 0

    const toggle = (p: DayOffYearPerson) => setPicked(before => {
        const after = new Map(before)
        if (!after.delete(p.id)) after.set(p.id, carrying(p))
        return after
    })
    const checkbox = (p: DayOffYearPerson) => p.action === 'carry' ? (
        <label className="ui-check-target">
            <input type="checkbox" className="ui-check" checked={picked.has(p.id)} disabled={!picked.has(p.id) && picked.size >= CARRY_AT_ONCE_MAX} onChange={() => toggle(p)} aria-label={t('ui_select_row').replace('{name}', nameOf(p))} />
        </label>
    ) : null

    // Their own history, on its Day off credit tab, for who can open it.
    const name = (p: DayOffYearPerson) => features.has('PAYROLL') && can('employees.view')
        ? <Link href={`/dashboard/employees/${p.id}/history?tab=day-off`} prefetch={false} className="ui-item-link"><bdi>{nameOf(p)}</bdi></Link>
        : <bdi>{nameOf(p)}</bdi>
    const marks = (p: DayOffYearPerson) => p.status === 'ARCHIVED' || p.estimated ? (
        <span className="ui-badge-row">
            {p.status === 'ARCHIVED' && <StatusBadge tone="neutral">{t(STATUS_WORD.ARCHIVED)}</StatusBadge>}
            {p.estimated && <StatusBadge tone="neutral">{t('dayoff_years_estimated')}</StatusBadge>}
        </span>
    ) : undefined
    const carriedIn = (p: DayOffYearPerson) => p.carriedIn > 0 && year !== null
        ? t('dayoff_years_carried_in').replace('{days}', days(p.carriedIn)).replace('{year}', text(year - 1))
        : undefined
    // Said for whoever has days that could be: nobody carries an empty balance.
    const carried = (p: DayOffYearPerson) => p.carried > 0
        ? <StatusBadge tone="good">{days(p.carried)}</StatusBadge>
        : p.left > 0 ? <span className="ui-hint">{t('dayoff_years_not_carried')}</span> : '—'
    const act = (p: DayOffYearPerson) => {
        const does = p.action
        // Named for its person, so a list of them isn't heard as the same button again and again.
        return does && (
            <span className="ui-row-actions">
                <Button size="sm" aria-label={t(does === 'carry' ? 'dayoff_carry_for' : 'dayoff_carry_undo_for').replace('{name}', nameOf(p))} onClick={() => setOpen({ does, person: carrying(p) })}>
                    {t(does === 'carry' ? 'dayoff_carry' : 'dayoff_carry_undo')}
                </Button>
            </span>
        )
    }

    const columns: Column<DayOffYearPerson>[] = [
        ...(carries ? [{ key: 'pick', header: t('ui_select_column'), hideHeader: true, cell: checkbox }] : []),
        {
            key: 'person', header: t('dayoff_years_col_person'), cell: p => (
                <div className="ui-person">
                    <Avatar name={nameOf(p)} />
                    <div><ItemTitle title={name(p)} detail={marks(p)} /></div>
                </div>
            ),
        },
        { key: 'base', header: t('dayoff_years_col_base'), cell: p => <ItemTitle title={days(p.base)} detail={carriedIn(p)} /> },
        { key: 'credit', header: t('dayoff_years_col_credit'), cell: p => days(p.credit) },
        { key: 'salary', header: t('dayoff_years_col_salary'), cell: p => p.salary > 0 ? days(p.salary) : '—' },
        { key: 'left', header: t('dayoff_years_col_left'), cell: p => <strong>{days(p.left)}</strong> },
        { key: 'carried', header: t('dayoff_years_col_carried').replace('{year}', next), cell: carried },
        ...(carries ? [{ key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: act }] : []),
    ]
    const line = (label: string, value: React.ReactNode) => <span>{label}: {value}</span>
    const filtered = !!show || !!query

    return (
        <Page>
            <PageHeader back={{ href: '/dashboard/employees', label: modules.label('employees') }} title={t('dayoff_years_title')} subtitle={t('dayoff_years_subtitle')} />

            <FilterBar
                search={<Field label={t('employees_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('employees_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={show ? 1 : 0}
                onReset={filtered ? resetFilters : undefined}
            >
                {list && list.years.length > 0 && (
                    <Field label={t('year')} hideLabel>{p => (
                        <Select {...p} icon={CalendarBlankIcon} value={String(year)} onChange={e => { setYearAsked(e.target.value); setPage(1); clear() }}
                            options={list.years.map(y => ({ value: String(y), label: text(y) }))} />
                    )}</Field>
                )}
                <Field label={t('dayoff_years_col_left')} hideLabel>{p => (
                    <Select {...p} icon={CircleHalfIcon} value={show} onChange={e => { setShow(e.target.value as DayOffYearShow | ''); setPage(1) }} options={[
                        { value: '', label: t('dayoff_years_show_all') },
                        { value: 'left', label: t('dayoff_years_show_left') },
                        { value: 'none', label: t('dayoff_years_show_none') },
                        { value: 'carried', label: t('dayoff_years_show_carried') },
                    ]} />
                )}</Field>
            </FilterBar>

            {picked.size > 0 && (
                <SelectionBar count={t('bulk_selected').replace('{count}', picked.size.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))}
                    clear={<Button variant="quiet" onClick={clear}>{t('bulk_assign_clear')}</Button>}>
                    <Button variant="primary" onClick={() => setOpen({ does: 'many' })}>{t('dayoff_carry_title')}</Button>
                </SelectionBar>
            )}

            {!result && !failed
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                : (
                    <DataList
                        caption={t('dayoff_years_title')}
                        columns={columns}
                        rows={people}
                        rowKey={p => p.id}
                        tone={p => picked.has(p.id) ? 'selected' : undefined}
                        card={p => (
                            <ListCard
                                title={<span className="ui-person">{checkbox(p)}{name(p)}</span>}
                                status={marks(p)}
                                details={[
                                    { icon: CalendarBlankIcon, text: line(t('dayoff_years_col_base'), <>{days(p.base)}{carriedIn(p) && <> ({carriedIn(p)})</>}</>) },
                                    { icon: UmbrellaIcon, text: line(t('dayoff_years_col_credit'), days(p.credit)) },
                                    ...(p.salary > 0 ? [{ icon: WalletIcon, text: line(t('dayoff_years_col_salary'), days(p.salary)) }] : []),
                                    { icon: HourglassIcon, text: line(t('dayoff_years_col_left'), <strong>{days(p.left)}</strong>) },
                                ]}
                                foot={p.left > 0 || p.carried > 0 ? <>
                                    {p.carried > 0 ? <StatusBadge tone="good">{t('dayoff_years_carried_n').replace('{days}', days(p.carried))}</StatusBadge> : <span className="ui-hint">{t('dayoff_years_not_carried')}</span>}
                                    {act(p)}
                                </> : undefined}
                            />
                        )}
                        footer={<Pager page={page} pageCount={list?.totalPages ?? 0} onPage={setPage} summary={countOf(t, locale, list?.total ?? 0, 'employees')} />}
                        empty={failed
                            ? <EmptyState icon={WarningCircleIcon} title={t('dayoff_years_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                            : filtered
                                ? <EmptyState icon={UmbrellaIcon} title={t('no_employees_found')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
                                : <EmptyState icon={UmbrellaIcon} title={t('dayoff_years_none')} detail={t('dayoff_years_none_body')} />}
                    />
                )}

            {year !== null && open?.does === 'carry' && <CarryOne key={open.person.id} person={open.person} year={year} onClose={() => setOpen(null)} onDone={() => { setOpen(null); clear(); void mutate() }} />}
            {year !== null && open?.does === 'undo' && <UndoCarry person={open.person} year={year} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void mutate() }} />}
            {year !== null && open?.does === 'many' && <CarryMany people={[...picked.values()]} year={year} onClose={() => setOpen(null)} onDone={() => { setOpen(null); clear(); void mutate() }} />}
        </Page>
    )
}
