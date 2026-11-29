'use client'

import { useMemo, useState } from 'react'
import { BuildingsIcon, CalendarBlankIcon, HourglassIcon, PlusIcon, ReceiptIcon, UserIcon, WalletIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import {
    Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, SearchInput, Select, StatusBadge, TotalTiles, type Column,
} from '@/components/ui'
import CostsHeader from '@/components/charges/CostsHeader'
import CostsTabs, { type CostsTab } from '@/components/charges/CostsTabs'
import { useViewer } from '@/lib/useCan'
import { countOf } from '@/lib/plural'
import { dayLabel } from '@/lib/cash-advances'
import { EXPENSE_STATUSES, STATUS_KEYS, statusTone, type ExpenseRow, type ExpenseStatus } from '@/lib/expenses'
import ExpenseDialog from './ExpenseDialog'
import OwnActions from './OwnActions'
import ReviewDialog from './ReviewDialog'
import { moneyIn, useExpenses, whyRejected } from './shared'

/** Whether a day is in this month, by the company's today ("2026-11-29"). */
const thisMonth = (iso: string | null, today: string) => !!iso && iso.slice(0, 7) === today.slice(0, 7)

/**
 * The Costs page on its Expenses tab (LATER_CHANGES_PLAN.md §7.25; DESIGN.md
 * §5.5, Expenses), for whoever approves expenses or pays them back, as far as
 * their scope reaches: the filters, the three totals, the list, and Review
 * for one waiting, with Change and Withdraw beside it for one the viewer
 * added. Add cost, the header's main button, for whoever may add one.
 * Paying back is step 25b's.
 */
export default function ExpensesTab({ tabs, waiting, adds }: { tabs: CostsTab[]; waiting: number; adds: boolean }) {
    const { t, locale } = useLanguage()
    const viewer = useViewer()
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const money = moneyIn(locale, t('egp'))
    const { url, data, failed, isLoading, isValidating, reload } = useExpenses(false, superAdmin)
    const [adding, setAdding] = useState(false)
    // One still waiting that the viewer added, being changed (the owner's choice on PR 460).
    const [changing, setChanging] = useState<ExpenseRow | null>(null)
    const [reviewing, setReviewing] = useState<ExpenseRow | null>(null)
    const [search, setSearch] = useState('')
    const [status, setStatus] = useState<ExpenseStatus | 'all'>('all')
    const [person, setPerson] = useState('')

    const rows = useMemo(() => data?.rows ?? [], [data])
    const people = useMemo(() => [...new Map(rows.map(r => [r.userId, r.personName])).entries()], [rows])
    const shown = rows.filter(r =>
        (status === 'all' || r.status === status)
        && (!person || r.userId === person)
        && (!search.trim() || `${r.purpose} ${r.personName}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
    const sum = (list: ExpenseRow[]) => list.reduce((a, r) => a + Number(r.amount), 0)
    const of = (s: ExpenseStatus) => rows.filter(r => r.status === s)
    const paidThisMonth = rows.filter(r => r.status === 'PAID' && thisMonth(r.decidedAt?.slice(0, 10) ?? null, data?.today ?? ''))
    const filtersOn = (status !== 'all' ? 1 : 0) + (person ? 1 : 0)
    const reset = () => { setSearch(''); setStatus('all'); setPerson('') }
    const viewerName = (viewer as { name?: string } | null)?.name ?? ''

    const badge = (r: ExpenseRow) => <StatusBadge tone={statusTone(r.status)}>{t(STATUS_KEYS[r.status])}</StatusBadge>
    const who = (r: ExpenseRow) => (
        <ItemTitle
            title={<bdi>{r.personName}</bdi>}
            detail={r.addedById && r.addedById !== r.userId && r.addedByName ? <span className="ui-hint">{t('expenses_added_by').replace('{name}', r.addedByName)}</span> : undefined}
        />
    )
    const what = (r: ExpenseRow) => <>
        <span><bdi>{r.purpose}</bdi></span>
        {r.status === 'REJECTED' && r.rejectionReason && <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div>}
    </>
    const receipt = (r: ExpenseRow) => r.receiptUrl
        ? <a href={r.receiptUrl} target="_blank" rel="noopener noreferrer">{t('expenses_receipt')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span></a>
        : <span className="ui-hint">{t('expenses_no_receipt')}</span>
    const open = (r: ExpenseRow) => (
        <Button size="sm" variant={r.mayDecide ? 'primary' : 'secondary'} onClick={() => setReviewing(r)}>
            {t(r.mayDecide ? 'expenses_review' : 'expenses_view')}
        </Button>
    )
    // Review or View, and for one still waiting that the viewer added, Change and Withdraw beside it.
    const actions = (r: ExpenseRow, place: 'row' | 'card') => r.mayChange
        ? <span className="ui-row-actions"><OwnActions expense={r} place={place} onChange={setChanging} onDone={reload} />{open(r)}</span>
        : open(r)

    const columns: Column<ExpenseRow>[] = [
        { key: 'person', header: t('expenses_col_person'), cell: who },
        { key: 'purpose', header: t('expenses_col_purpose'), cell: what },
        { key: 'date', header: t('expenses_col_date'), cell: r => <span className="ui-nowrap">{dayLabel(r.spentOn, locale)}</span> },
        { key: 'receipt', header: t('expenses_col_receipt'), cell: receipt },
        { key: 'amount', header: t('expenses_col_amount'), align: 'end', cell: r => <strong className="ui-nowrap ui-num">{money(r.amount)}</strong> },
        { key: 'status', header: t('expenses_col_status'), cell: badge },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell: r => actions(r, 'row') },
    ]

    const empty = failed
        ? <EmptyState icon={WarningCircleIcon} title={t('expenses_load_failed')} action={<Button busy={isValidating} onClick={reload}>{t('try_again')}</Button>} />
        : search || filtersOn > 0
            ? <EmptyState icon={WalletIcon} title={t('expenses_none_found')} action={<Button variant="quiet" onClick={reset}>{t('ui_reset_filters')}</Button>} />
            : <EmptyState icon={ReceiptIcon} title={t('expenses_none')} />

    return (
        <Page>
            <CostsHeader action={adds && data && !superAdmin ? <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('expenses_add')}</Button> : undefined} />
            {tabs.length > 1 && <CostsTabs current="expenses" tabs={tabs} waiting={waiting} />}
            {!url
                ? <div className="ui-panel"><EmptyState icon={BuildingsIcon} title={t('expenses_pick_company')} /></div>
                : <>
                    <FilterBar
                        search={<Field label={t('expenses_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('expenses_search')} value={search} onChange={e => setSearch(e.target.value)} />}</Field>}
                        activeCount={filtersOn}
                        onReset={filtersOn > 0 || search ? reset : undefined}
                    >
                        <Field label={t('expenses_col_person')} hideLabel>{p => (
                            <Select {...p} icon={UserIcon} value={person} onChange={e => setPerson(e.target.value)} options={[
                                { value: '', label: t('expenses_col_person') },
                                ...people.map(([id, name]) => ({ value: id, label: name })),
                            ]} />
                        )}</Field>
                        <Field label={t('expenses_filter_status')} hideLabel>{p => (
                            <Select {...p} value={status} onChange={e => setStatus(e.target.value as ExpenseStatus | 'all')} options={[
                                { value: 'all', label: t('expenses_status_all') },
                                ...EXPENSE_STATUSES.map(s => ({ value: s, label: t(STATUS_KEYS[s]) })),
                            ]} />
                        )}</Field>
                    </FilterBar>

                    {data && (
                        <TotalTiles items={[
                            { label: t('expenses_status_waiting'), value: money(sum(of('WAITING'))), note: countOf(t, locale, of('WAITING').length, 'expenses') },
                            { label: t('expenses_total_approved'), value: money(sum(of('APPROVED'))), note: countOf(t, locale, of('APPROVED').length, 'expenses') },
                            { label: t('expenses_total_paid_month'), value: money(sum(paidThisMonth)), note: countOf(t, locale, paidThisMonth.length, 'expenses') },
                        ]} />
                    )}

                    {isLoading
                        ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('expenses_loading')} /></div>
                        : (
                            <DataList
                                caption={t('costs_tab_expenses')}
                                columns={columns}
                                rows={shown}
                                rowKey={r => r.id}
                                card={r => (
                                    <ListCard
                                        title={<bdi>{r.personName}</bdi>}
                                        status={badge(r)}
                                        note={what(r)}
                                        details={[
                                            { icon: WalletIcon, text: <strong className="ui-num">{money(r.amount)}</strong> },
                                            { icon: CalendarBlankIcon, text: <span>{dayLabel(r.spentOn, locale)}</span> },
                                            { icon: ReceiptIcon, text: receipt(r) },
                                            ...(r.addedById && r.addedById !== r.userId && r.addedByName ? [{ icon: UserIcon, text: <span>{t('expenses_added_by').replace('{name}', r.addedByName)}</span> }] : []),
                                        ]}
                                        foot={actions(r, 'card')}
                                    />
                                )}
                                empty={empty}
                            />
                        )}
                </>}

            {data && (adding || changing) && (
                <ExpenseDialog
                    open
                    editing={changing}
                    rule={data.rule}
                    today={data.today}
                    people={changing ? [] : data.people}
                    viewer={{ id: viewer?.id ?? '', name: viewerName }}
                    onClose={() => { setAdding(false); setChanging(null) }}
                    onSaved={reload}
                />
            )}
            <ReviewDialog expense={reviewing} viewerId={viewer?.id ?? ''} onClose={() => setReviewing(null)} onDecided={reload} />
        </Page>
    )
}
