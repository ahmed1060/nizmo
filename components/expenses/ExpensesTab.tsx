'use client'

import { useState } from 'react'
import { BuildingsIcon, CalendarBlankIcon, HourglassIcon, PlusIcon, ReceiptIcon, UserIcon, WalletIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import {
    Button, ButtonLink, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, Pager, pageInRange, SearchInput, SearchSelect, Select, StatusBadge, TotalTiles, type Column,
} from '@/components/ui'
import CostsHeader from '@/components/charges/CostsHeader'
import CostsTabs, { type CostsTab } from '@/components/charges/CostsTabs'
import { useViewer } from '@/lib/useCan'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import { PeriodSelect } from '@/components/filters/PeriodSelect'
import { isFilterPeriod } from '@/lib/appraisal-period'
import { useCompany } from '@/context/CompanyContext'
import { countOf } from '@/lib/plural'
import { dayLabel } from '@/lib/cash-advances'
import { EXPENSE_STATUSES, STATUS_KEYS, latest, statusTone, type ExpenseRow, type ExpenseStatus } from '@/lib/expenses'
import ExpenseDialog from './ExpenseDialog'
import OwnActions from './OwnActions'
import ReviewDialog from './ReviewDialog'
import PayBackDialog from './PayBackDialog'
import { costNameOf, moneyIn, paidHow, useExpenses, whyRejected } from './shared'
import ExtraFilterSelects from '@/components/filters/ExtraFilterSelects'
import { teamFilter } from '@/components/filters/extra-filters'
import { useNameFilter } from '@/components/lists/useNameFilter'
import { fileHref } from '@/lib/stored-files'

/**
 * The Costs page on its Expenses tab (LATER_CHANGES_PLAN.md §7.25; DESIGN.md
 * §5.5, Expenses), for whoever approves expenses or pays them back, as far as
 * their scope reaches: the filters, the three totals, the list, and Review
 * for one waiting, with Change and Delete beside it for one the viewer
 * added, and Delete alone for whoever may delete others' before approval
 * (§7.66), who sees what waits and no statement (`reports`). Add cost, the
 * header's main button, for whoever may add one; the Super Admin, with a
 * company picked, for someone of it. A page at a time, filtered, searched
 * and summed by the server (Codex on PR 460). Pay back for one approved, for
 * whoever pays expenses back, and a paid one says how and when (25b-1).
 */
export default function ExpensesTab({ tabs, waiting, adds, reports = true }: { tabs: CostsTab[]; waiting: number; adds: boolean; reports?: boolean }) {
    const { t, locale } = useLanguage()
    const viewer = useViewer()
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const money = moneyIn(locale, t('egp'))
    const { selectedCompanyId } = useCompany()
    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    const [page, setPage] = useAddressPage()
    const { query, setQuery, search, clearSearch } = useAddressSearch('search', setPage)
    const [status, setStatus] = useAddressState<ExpenseStatus | 'all'>('status', 'all', raw => EXPENSE_STATUSES.some(s => s === raw))
    const [person, setPerson] = useAddressState<string>('person', '')
    // A saved cost name, its totals with it (the owner's choice on PR 460).
    const [costName, setCostName] = useAddressState<string>('costNameId', '')
    const [approved, setApproved] = useAddressState<string>('approved', '', isFilterPeriod)
    const nameFilter = useNameFilter('COST_NAME', 'costNameId', costName)
    // Their team's alone, opened from a number on Home that counted those (§7.74).
    const [view, setView] = useAddressState<'' | 'team'>('view', '', raw => raw === 'team')
    const whose = teamFilter(view || null, t('team_filter_label'), t('all_employees'), t('team_filter_mine'))
    const { url, data, failed, isLoading, isValidating, reload } = useExpenses(false, superAdmin, { page, status, person, costName, approved, q: search, team: view === 'team' })
    const [adding, setAdding] = useState(false)
    // One still waiting that the viewer added, being changed (the owner's choice on PR 460).
    const [changing, setChanging] = useState<ExpenseRow | null>(null)
    const [reviewing, setReviewing] = useState<ExpenseRow | null>(null)
    const [paying, setPaying] = useState<ExpenseRow | null>(null)

    const pages = data?.pages ?? 1
    useCompanyChange(selectedCompanyId, () => { setPage(1); setPerson(''); setCostName(''); setReviewing(null); setPaying(null); setChanging(null); setAdding(false) })
    useAdjustOnChange([pages], () => setPage(p => pageInRange(p, pages)))

    const rows = data?.rows ?? []
    const filtersOn = (status !== 'all' ? 1 : 0) + (person ? 1 : 0) + (costName ? 1 : 0) + (approved ? 1 : 0) + whose.length
    const reset = () => { clearSearch(); setStatus('all'); setPerson(''); setCostName(''); setApproved(''); setView(''); setPage(1) }
    // Review shows the expense as the list now has it, changed meanwhile (Codex on PR 460).
    const reviewed = latest(reviewing, rows)
    const paid = latest(paying, rows)
    const viewerName = (viewer as { name?: string } | null)?.name ?? ''

    const badge = (r: ExpenseRow) => <StatusBadge tone={statusTone(r.status)}>{t(STATUS_KEYS[r.status])}</StatusBadge>
    const who = (r: ExpenseRow) => (
        <ItemTitle
            title={<bdi>{r.personName}</bdi>}
            detail={r.addedById && r.addedById !== r.userId && r.addedByName ? <span className="ui-hint">{t('expenses_added_by').replace('{name}', r.addedByName)}</span> : undefined}
        />
    )
    const what = (r: ExpenseRow) => <>
        {costNameOf(r)}
        {r.automaticPaymentFailure && <div className="ui-hint">{t(r.automaticPaymentFailure === 'CASH_ADVANCES_OFF'
            ? 'costs_auto_custody_unavailable' : r.automaticPaymentFailure === 'EXPENSE_PAYSLIP_UNAVAILABLE'
            ? 'costs_auto_payslip_unavailable' : 'costs_auto_recipient_unavailable')}</div>}
        {r.status === 'REJECTED' && r.rejectionReason && <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div>}
        {paidHow(t, r, money, locale) && <div className="ui-hint">{paidHow(t, r, money, locale)}</div>}
    </>
    const receipt = (r: ExpenseRow) => r.receiptUrl
        ? <a href={fileHref(r.receiptUrl)} target="_blank" rel="noopener noreferrer">{t('expenses_receipt')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span></a>
        : <span className="ui-hint">{t('expenses_no_receipt')}</span>
    // Outlined, so Add expense is the page's one filled button (DESIGN.md §2.2).
    // Review for one waiting, Pay back for one approved, View for the rest.
    const open = (r: ExpenseRow) => r.mayPay
        ? <Button size="sm" onClick={() => setPaying(r)}>{t('expenses_pay_back')}</Button>
        : (
            <Button size="sm" onClick={() => setReviewing(r)}>
                {t(r.mayDecide ? 'expenses_review' : 'expenses_view')}
            </Button>
        )
    // Review or View, and for one still waiting, Change and Delete beside it, as the server offers them.
    const actions = (r: ExpenseRow, place: 'row' | 'card') => r.mayChange || r.mayDelete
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
        : query || search || filtersOn > 0
            ? <EmptyState icon={WalletIcon} title={t('expenses_none_found')} action={<Button variant="quiet" onClick={reset}>{t('ui_reset_filters')}</Button>} />
            : <EmptyState icon={ReceiptIcon} title={t('expenses_none')} />

    return (
        <Page>
            <CostsHeader action={url && <div className="ui-row-actions">
                {reports && <ButtonLink href="/dashboard/costs/expenses/statement">{t('expense_statement_title')}</ButtonLink>}
                {adds && data && <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('expenses_add')}</Button>}
            </div>} />
            {tabs.length > 1 && <CostsTabs current="expenses" tabs={tabs} waiting={data?.waiting ?? waiting} />}
            {!url
                ? <div className="ui-panel"><EmptyState icon={BuildingsIcon} title={t('expenses_pick_company')} /></div>
                : <>
                    <FilterBar
                        search={<Field label={t('expenses_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('expenses_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                        activeCount={filtersOn}
                        onReset={filtersOn > 0 || query || search ? reset : undefined}
                    >
                        <Field label={t('expenses_col_person')} hideLabel>{p => (
                            <SearchSelect {...p} icon={UserIcon} value={person} onValueChange={v => { setPerson(v); setPage(1) }} options={[
                                { value: '', label: t('expenses_col_person') },
                                ...(data?.persons ?? []).map(p => ({ value: p.id, label: p.name })),
                            ]} />
                        )}</Field>
                        <ExtraFilterSelects filters={[...whose, ...nameFilter]} onPick={(key, value) => { if (key === 'view') setView(value === 'team' ? 'team' : ''); else setCostName(value); setPage(1) }} />
                        <Field label={t('expenses_filter_status')} hideLabel>{p => (
                            <Select {...p} value={status} onChange={e => { setStatus(e.target.value as ExpenseStatus | 'all'); setPage(1) }} options={[
                                { value: 'all', label: t('expenses_status_all') },
                                ...EXPENSE_STATUSES.map(s => ({ value: s, label: t(STATUS_KEYS[s]) })),
                            ]} />
                        )}</Field>
                        <PeriodSelect about={t('approved_when')} value={approved} onChange={period => { setApproved(period); setPage(1) }} />
                    </FilterBar>

                    {data && (
                        <TotalTiles items={[
                            { label: t('expenses_status_waiting'), value: money(data.totals.waiting.amount), note: countOf(t, locale, data.totals.waiting.count, 'expenses') },
                            { label: t('expenses_total_approved'), value: money(data.totals.approved.amount), note: countOf(t, locale, data.totals.approved.count, 'expenses') },
                            { label: t('expenses_total_paid_month'), value: money(data.totals.paidThisMonth.amount), note: countOf(t, locale, data.totals.paidThisMonth.count, 'expenses') },
                        ]} />
                    )}

                    {isLoading
                        ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('expenses_loading')} /></div>
                        : (
                            <DataList
                                caption={t('costs_tab_expenses')}
                                columns={columns}
                                rows={rows}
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
                                footer={data && data.total > 0 ? <Pager page={data.page} pageCount={pages} onPage={setPage} summary={countOf(t, locale, data.total, 'expenses')} /> : undefined}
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
                    forSomeoneOnly={superAdmin}
                    namesFromList={data.namesFromList}
                    companyId={selectedCompanyId}
                    viewer={{ id: viewer?.id ?? '', name: viewerName }}
                    onClose={() => { setAdding(false); setChanging(null) }}
                    onSaved={reload}
                />
            )}
            <ReviewDialog expense={reviewed} viewerId={viewer?.id ?? ''} onClose={() => setReviewing(null)} onDecided={reload} />
            <PayBackDialog expense={paid} viewerId={viewer?.id ?? ''} onClose={() => setPaying(null)} onPaid={reload} />
        </Page>
    )
}
