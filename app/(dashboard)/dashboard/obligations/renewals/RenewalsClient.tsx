'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarBlankIcon, ProhibitIcon, RepeatIcon, StorefrontIcon, UserIcon } from '@phosphor-icons/react/ssr'
import { useLive } from '@/components/LiveUpdates'
import ExtraFilterSelects from '@/components/filters/ExtraFilterSelects'
import { useEmployeeOptions } from '@/components/filters/useEmployeeOptions'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import { usePlaceFilters } from '@/components/locations/usePlaceFilters'
import { ChangeRenewal, StopRenewal } from '@/components/obligations/RenewalDialogs'
import { RenewalDay } from '@/components/obligations/RenewalDay'
import {
    Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, Person, SearchInput, SearchSelect, SelectionBar, type Column,
} from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { clientName } from '@/lib/client-list'
import { personName, type PersonNames } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { RECURRENCE_STYLE } from '@/lib/recurrence'
import type { Renewal } from '@/lib/renewals'
import type { TranslationKey } from '@/lib/translations'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useModules } from '@/lib/useModules'

type Row = Renewal & { people: ({ id: string } & PersonNames)[] }
type Open = { does: 'change' | 'stop'; ids: string[] }

/**
 * The renewals register (LATER_CHANGES_PLAN.md §7.86; DESIGN.md §5.5): what
 * repeats, its deadline now and when it renews next, with Change date and
 * Stop renewal on each, and on all those selected, on any page of the list.
 */
export default function RenewalsClient({ rows, selectable, total, page, totalPages, today }: {
    rows: Row[]
    /** Every result this person may change, on every page. */
    selectable: Renewal[]
    total: number
    page: number
    totalPages: number
    /** Today, for leaving this year out of the dates. */
    today: string
}) {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const router = useRouter()
    // The overnight run, or somebody else, makes, edits or stops one: the list as it is now.
    useLive('obligations', () => router.refresh())

    const { picked: address, go } = useListAddress('/dashboard/obligations/renewals')
    const filters = { search: address.get('search') || '', employeeId: address.get('employeeId') || '', clientId: address.get('clientId') || '' }
    const employeeOptions = useEmployeeOptions()
    const clientFilter = usePlaceFilters({ clientId: filters.clientId })
    const { query, setQuery, clear: clearSearch } = useSearchField(filters.search, go)
    const filtersOn = (filters.employeeId ? 1 : 0) + clientFilter.filter(f => f.value).length
    const resetFilters = () => { clearSearch(); go({ search: '', employeeId: '', clientId: '' }) }

    const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
    const [open, setOpen] = useState<Open | null>(null)
    const clear = () => setTicked(new Set())
    // Narrowed differently, what was selected may be out of sight: it starts again.
    useAdjustOnChange([filters.search, filters.employeeId, filters.clientId], clear)
    // Only what's still there to change: one renewed or stopped meanwhile drops out.
    const selected = selectable.filter(r => ticked.has(r.id))
    const all = selectable.length > 0 && selected.length === selectable.length
    const toggle = (id: string) => setTicked(before => {
        const after = new Set(before)
        if (!after.delete(id)) after.add(id)
        return after
    })
    const opened = open ? selectable.filter(r => open.ids.includes(r.id)) : []
    const done = () => { setOpen(null); clear(); router.refresh() }

    const acts = selectable.length > 0
    const box = (on: boolean, label: string, change: () => void, some = false) => (
        <input type="checkbox" className="ui-check" checked={on} ref={el => { if (el) el.indeterminate = some }} onChange={change} aria-label={label} />
    )
    const selectAll = () => box(all, t('renewals_select_all'), () => setTicked(all ? new Set() : new Set(selectable.map(r => r.id))), selected.length > 0 && !all)
    const checkbox = (r: Row) => r.mayChange
        ? <label className="ui-check-target">{box(ticked.has(r.id), t('ui_select_row').replace('{name}', r.title), () => toggle(r.id))}</label>
        : null

    const title = (r: Row) => <Link href={`/dashboard/obligations/${r.id}`} prefetch={false} className="ui-item-link"><bdi>{r.title}</bdi></Link>
    const details = (r: Row) => [
        ...(r.client ? [{ icon: StorefrontIcon, text: <bdi>{clientName(r.client, locale)}</bdi> }] : []),
        { icon: RepeatIcon, text: t(RECURRENCE_STYLE[r.recurrence].labelKey as TranslationKey) },
    ]
    const names = (r: Row) => r.people.map(p => personName(p, locale))
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const day = (iso: string) => <RenewalDay day={iso} today={today} />
    const next = (r: Row) => {
        const [before, after] = t('renewals_once_then').split('{date}')
        return <>
            <div className="ui-renewal-next">{day(r.next)}</div>
            {r.then && <div className="ui-item-detail"><span>{before}{day(r.then)}{after}</span></div>}
        </>
    }
    const actions = (r: Row) => r.mayChange && (
        <span className="ui-row-actions">
            {/* Named for its obligation, so a list of them isn't heard as the same button again and again. */}
            <Button size="sm" icon={CalendarBlankIcon} aria-label={t('renewals_change_for').replace('{name}', r.title)} onClick={() => setOpen({ does: 'change', ids: [r.id] })}>{t('renewals_change')}</Button>
            <Button size="sm" variant="quiet" icon={ProhibitIcon} aria-label={t('renewals_stop_for').replace('{name}', r.title)} onClick={() => setOpen({ does: 'stop', ids: [r.id] })}>{t('renewals_stop')}</Button>
        </span>
    )

    const columns: Column<Row>[] = [
        ...(acts ? [{ key: 'pick', header: t('renewals_select_all'), head: <label className="ui-check-target">{selectAll()}</label>, cell: checkbox }] : []),
        { key: 'obligation', header: t('obligations_col_obligation'), cell: r => <ItemTitle title={title(r)} details={details(r)} /> },
        { key: 'who', header: t('assignees_label'), cell: r => <Person names={names(r)} moreLabel={n => `+${num(n)}`} /> },
        { key: 'current', header: t('renewals_col_current'), cell: r => day(r.current) },
        { key: 'next', header: t('renewals_col_next'), cell: next },
        ...(acts ? [{ key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: actions }] : []),
    ]
    const narrowed = filtersOn > 0 || !!filters.search

    return (
        <Page>
            <PageHeader back={{ href: '/dashboard/obligations', label: modules.label('obligations') }} title={t('renewals_title')} subtitle={t('renewals_subtitle')} />

            {(total > 0 || narrowed) && (
                <FilterBar
                    search={<Field label={t('obligations_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('obligations_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                    activeCount={filtersOn}
                    onReset={narrowed || query ? resetFilters : undefined}
                >
                    {employeeOptions && (
                        <Field label={t('assignee_label')} hideLabel>{p => (
                            <SearchSelect {...p} icon={UserIcon} value={filters.employeeId} onValueChange={v => go({ employeeId: v })} options={employeeOptions} />
                        )}</Field>
                    )}
                    <ExtraFilterSelects filters={clientFilter} onPick={(key, value) => go({ [key]: value })} />
                </FilterBar>
            )}

            {selected.length > 0 && (
                <SelectionBar sticky count={t('bulk_selected').replace('{count}', num(selected.length))} clear={<Button variant="quiet" onClick={clear}>{t('bulk_assign_clear')}</Button>}>
                    <Button icon={CalendarBlankIcon} onClick={() => setOpen({ does: 'change', ids: selected.map(r => r.id) })}>{t('renewals_change')}</Button>
                    <Button icon={ProhibitIcon} onClick={() => setOpen({ does: 'stop', ids: selected.map(r => r.id) })}>{t('renewals_stop')}</Button>
                </SelectionBar>
            )}

            <DataList
                caption={t('renewals_title')}
                columns={columns}
                rows={rows}
                rowKey={r => r.id}
                tone={r => ticked.has(r.id) ? 'selected' : undefined}
                cardsHead={acts && <label>{selectAll()}<span aria-hidden>{t('renewals_select_all')}</span></label>}
                card={r => (
                    <ListCard
                        title={<span className="ui-person">{checkbox(r)}{title(r)}</span>}
                        details={[...details(r), { icon: UserIcon, text: <span>{t('assignees_label')}: <bdi>{names(r).join(locale === 'ar' ? '، ' : ', ')}</bdi></span> }]}
                        foot={<>
                            <dl className="ui-renewal-dates">
                                <div><dt>{t('renewals_col_current')}</dt><dd>{day(r.current)}</dd></div>
                                <div><dt>{t('renewals_col_next')}</dt><dd>{next(r)}</dd></div>
                            </dl>
                            {actions(r)}
                        </>}
                    />
                )}
                footer={<Pager page={page} pageCount={totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, total, 'obligations')} />}
                empty={narrowed
                    ? <EmptyState icon={RepeatIcon} title={t('renewals_empty_filters')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
                    : <EmptyState icon={RepeatIcon} title={t('renewals_empty')} detail={t('renewals_empty_detail')} />}
            />

            {open?.does === 'change' && opened.length > 0 && <ChangeRenewal key={open.ids.join()} items={opened} today={today} onClose={() => setOpen(null)} onDone={done} />}
            {open?.does === 'stop' && opened.length > 0 && <StopRenewal items={opened} onClose={() => setOpen(null)} onDone={done} />}
        </Page>
    )
}
