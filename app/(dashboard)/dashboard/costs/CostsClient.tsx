'use client'
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CheckCircleIcon, CoinsIcon, SortAscendingIcon, UserIcon, WalletIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useCan } from '@/lib/useCan'
import { usePlaceFilters } from '@/components/locations/usePlaceFilters'
import { useNameFilter } from '@/components/lists/useNameFilter'
import { countOf } from '@/lib/plural'
import { personName, type PersonNames } from '@/lib/names'
import type { CostFilters, TaskCostPaymentScope } from '@/lib/task-cost-payment'
import TaskCostsPayBackDialog from '@/components/expenses/TaskCostsPayBackDialog'
import LegacyBalancePayDialog from '@/components/costs/LegacyBalancePayDialog'
import { paidHow } from '@/components/expenses/shared'
import type { TranslationKey } from '@/lib/translations'
import DateRangePicker from '@/components/DateRangePicker'
import CostsHeader from '@/components/charges/CostsHeader'
import ExtraFilterSelects from '@/components/filters/ExtraFilterSelects'
import { pickExtra } from '@/components/filters/extra-filters'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import { useLive } from '@/components/LiveUpdates'
import { useArrivals } from '@/components/useArrivals'
import { useEmployeeOptions } from '@/components/filters/useEmployeeOptions'
import {
    Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, Pager, SearchInput, SearchSelect, Select, StatusBadge, TotalTiles,
    taskStatusTone, type Column,
} from '@/components/ui'

interface CostsClientProps {
    /** The page's tabs, for whoever also sees what clients are charged (CLIENTS_PLAN.md §6.4). */
    tabs?: ReactNode
    rows: CostRow[]
    /** Tasks on the list, what's paid included, for its pages. */
    total: number
    /** Of them, those with something still due: the tasks to pay. All of them, unless said. */
    dueTasks?: number
    page: number
    totalPages: number
    /** What the whole filtered list still owes, or the picked employee's share of it (CLIENTS_PLAN.md §3.5). */
    totalDue: number
    canPayBatch: boolean
    /** The cost name the list is filtered by, which each card's amount is of. */
    costName?: string | null
}

type CostRow = {
    taskId: string
    costId?: string
    title: string
    status: string
    updatedAt: string
    amount: number
    description?: string | null
    recipient?: PersonNames
    assignees?: PersonNames[]
    userId: string | null
    fromAdvance?: number
    automaticPaymentFailure?: string | null
    /** Paid, or on its way on a payslip or settlement: kept on the list, marked so, with no Pay button. */
    paid?: PaidMark
}

type PaidMark = {
    status: 'PAID' | 'APPROVED'
    payWay: 'CUSTODY' | 'CASH' | 'PAYSLIP' | 'SETTLEMENT' | null
    fromCustody: string | null
    paidOn: string | null
    payslip: { year: number; month: number } | null
}

type Entry = CostRow & { displayCost: number; displayAssignee: { id: string | null; name: string } }

/** How the list is ordered, within the page shown. */
const SORTS = {
    date_desc: 'costs_sort_newest',
    date_asc: 'costs_sort_oldest',
    amount_desc: 'costs_sort_highest',
    amount_asc: 'costs_sort_lowest',
} as const satisfies Record<string, TranslationKey>
type SortKey = keyof typeof SORTS

/** Employee Costs lists each payable cost alongside any older balance requiring review. */
export default function CostsClient({ tabs, rows, total, dueTasks = total, page, totalPages, totalDue, canPayBatch, costName }: CostsClientProps) {
    const { t, locale } = useLanguage()
    const router = useRouter()
    // What's picked shows at once, and the address follows (useListAddress).
    const { picked, listed: committed, go } = useListAddress('/dashboard/costs')

    const filtersOf = (address: URLSearchParams) => ({
        company: address.get('company') || '',
        employeeId: address.get('employeeId') || '',
        dateFrom: address.get('dateFrom') || '',
        dateTo: address.get('dateTo') || '',
        search: address.get('search') || '',
        clientId: address.get('clientId') || '',
        locationId: address.get('locationId') || '',
        costNameId: address.get('costNameId') || '',
    })
    const filters = filtersOf(picked)
    const listed = filtersOf(committed)
    const placeFilters = usePlaceFilters({ clientId: filters.clientId, locationId: filters.locationId })
    const costNameFilter = useNameFilter('COST_NAME', 'costNameId', filters.costNameId)
    const extraFilters = [...placeFilters, ...costNameFilter]

    const { companyWide } = useCan()
    const [payment, setPayment] = useState<{ scope: TaskCostPaymentScope; filters: CostFilters } | null>(null)
    // An older balance with no cost rows, paid on its own (LegacyBalancePayDialog).
    const [settling, setSettling] = useState<Entry | null>(null)
    const employeeOptions = useEmployeeOptions()

    const filteredEntries: Entry[] = rows.map(row => ({
        ...row, displayCost: row.amount,
        displayAssignee: {
            id: row.userId,
            name: row.recipient ? personName(row.recipient, locale)
                : row.assignees?.map(person => personName(person, locale)).filter(Boolean).join(locale === 'ar' ? '، ' : ', ') || t('unknown_user'),
        },
    }))

    const sortParam = `${picked.get('sortBy') || 'date'}_${picked.get('sortOrder') || 'desc'}`
    const sortKey: SortKey = sortParam in SORTS ? sortParam as SortKey : 'date_desc'
    const [sortBy, sortOrder] = sortKey.split('_') as ['date' | 'amount', 'asc' | 'desc']
    // What's still due comes first, as the pages have it; what's paid after.
    const sortedEntries = [...filteredEntries].sort((a, b) => {
        if (!a.paid !== !b.paid) return a.paid ? 1 : -1
        const comparison = sortBy === 'amount'
            ? a.displayCost - b.displayCost
            : new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()
        return sortOrder === 'asc' ? comparison : -comparison
    })
    const rowKey = (e: Entry) => `${e.taskId}-${e.costId ?? `legacy-${e.displayAssignee.id ?? 'task'}`}`

    // Drawn again as the company's tasks change, which a cost added, removed
    // or paid changes, and as its costs do; the search, filters and page are
    // in the address, and stay (REALTIME_PLAN.md, part 4b).
    useLive(['tasks', 'costs'], () => router.refresh())
    // A row someone else added or changed is tinted, by what it shows: not as
    // its task changes in a way it doesn't show, or as another person's
    // share of the same task is paid.
    const shownOf = (e: Entry) => ({
        key: rowKey(e), title: e.title, status: e.status, cost: e.displayCost,
        person: e.displayAssignee.name, fromAdvance: listed.costNameId ? 0 : e.fromAdvance ?? 0,
        paid: e.paid ? `${e.paid.status}:${e.paid.payWay ?? ''}` : '',
    })
    const arrivals = useArrivals(['tasks', 'costs'], sortedEntries.map(shownOf), row => row.key)

    // Sent once typing pauses.
    const { query, setQuery, clear } = useSearchField(filters.search, go)

    const pickFilter = (key: string, value: string) => {
        const values = Object.fromEntries(extraFilters.map(f => [f.key, f.value]))
        go(pickExtra(extraFilters, values, key, value))
    }
    const filtersOn = (filters.employeeId ? 1 : 0) + (filters.dateFrom || filters.dateTo ? 1 : 0) + extraFilters.filter(f => f.value).length
    const resetFilters = () => {
        clear()
        go({ employeeId: '', dateFrom: '', dateTo: '', search: '', clientId: '', locationId: '', costNameId: '', sortBy: '', sortOrder: '' })
    }

    const openPayment = (scope: TaskCostPaymentScope) => setPayment({ scope, filters: listed })
    const payButton = companyWide('tasks.pay') && canPayBatch && (
        <Button variant="primary" icon={CheckCircleIcon} onClick={() => openPayment({ all: true })}>
            {t('expenses_pay_back')}
        </Button>
    )

    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    // What each amount is: the cost name the list is filtered by, or what's to pay back.
    const amountIs = listed.costNameId && costName ? costName : t('advances_to_pay_back')
    const person = (e: Entry) => <bdi>{e.displayAssignee.name}</bdi>
    const task = (e: Entry) => <Link href={`/dashboard/tasks/${e.taskId}`} prefetch={false} className="ui-item-link"><bdi>{e.title}</bdi></Link>
    const badge = (e: Entry) => <StatusBadge tone={taskStatusTone(e.status)}>{t(`status_${e.status.toLowerCase()}` as TranslationKey)}</StatusBadge>
    // What their cash advance paid of it, never paid again (CLIENTS_PLAN.md §7.2).
    const advanced = (e: Entry) => !listed.costNameId && (e.fromAdvance ?? 0) > 0

    const detail = (e: Entry) => {
        const label = e.description ? <bdi>{e.description}</bdi> : e.costId ? undefined : t(e.paid ? 'costs_paid_share' : 'costs_pay_legacy_short')
        if (e.paid) {
            // Marked paid with its share inside the task: nothing says how, so nothing's said.
            const how = e.paid.payWay ? paidHow(t, { amount: String(e.displayCost), ...e.paid }, n => money(Number(n)), locale) : null
            return how ? <>{label}<span className="ui-hint">{how}</span></> : label
        }
        const failure = e.automaticPaymentFailure
        if (!failure) return label
        return <>{label}<span className="ui-hint">{t(failure === 'CASH_ADVANCES_OFF'
            ? 'costs_auto_custody_unavailable' : failure === 'EXPENSE_PAYSLIP_UNAVAILABLE'
            ? 'costs_auto_payslip_unavailable' : 'costs_auto_recipient_unavailable')}</span></>
    }
    // Paid: marked so, and never offered again. On a payslip or settlement, on its way.
    const paidBadge = (paid: PaidMark) => paid.status === 'PAID'
        ? <StatusBadge tone="good">{t('my_costs_task_paid')}</StatusBadge>
        : <StatusBadge tone="progress">{t('costs_paid_on_its_way')}</StatusBadge>
    const pay = (e: Entry) => e.paid ? paidBadge(e.paid) : e.costId
        ? <Button size="sm" onClick={() => openPayment({ costId: e.costId! })}>{t('expenses_pay_back')}</Button>
        // An older balance: one person's, listed only where they may be paid, or the task's, by whoever pays company-wide.
        : (e.userId || companyWide('tasks.pay')) && <Button size="sm" onClick={() => setSettling(e)}>{t('expenses_pay_back')}</Button>
    const columns: Column<Entry>[] = [
        { key: 'task', header: t('costs_col_task'), cell: e => <ItemTitle title={task(e)} detail={detail(e)} /> },
        { key: 'person', header: t('costs_col_employee'), cell: person },
        {
            key: 'amount', header: amountIs, align: 'end', cell: e => (
                <>
                    <strong className="ui-nowrap ui-num">{money(e.displayCost)}</strong>
                    {advanced(e) && <div className="ui-item-detail ui-nowrap">{t('advances_from_advance')}: <span className="ui-num">{money(e.fromAdvance ?? 0)}</span></div>}
                </>
            ),
        },
        { key: 'status', header: t('status_label'), cell: badge },
        { key: 'pay', header: t('expenses_pay_back'), align: 'end', cell: pay },
    ]

    const empty = filtersOn > 0 || filters.search
        ? <EmptyState icon={CoinsIcon} title={t('no_costs_found_filters')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
        : <EmptyState icon={CoinsIcon} title={t('no_costs_found_yet')} />

    return (
        <Page>
            <CostsHeader action={payButton} />
            {tabs}

            <FilterBar
                search={<Field label={t('costs_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('costs_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                {employeeOptions && (
                    <Field label={t('costs_col_employee')} hideLabel>{p => (
                        <SearchSelect {...p} icon={UserIcon} value={filters.employeeId} onValueChange={v => go({ employeeId: v })} options={employeeOptions} />
                    )}</Field>
                )}
                <ExtraFilterSelects filters={extraFilters} onPick={pickFilter} />
                <DateRangePicker hideLabel dateFrom={filters.dateFrom} dateTo={filters.dateTo} onChange={(dateFrom, dateTo) => go({ dateFrom, dateTo })} />
                <Field label={t('sort_by')} hideLabel>{p => (
                    <Select {...p} icon={SortAscendingIcon} value={sortKey} onChange={e => { const [by, order] = e.target.value.split('_'); go({ sortBy: by, sortOrder: order, page: String(page) }) }}
                        options={(Object.keys(SORTS) as SortKey[]).map(k => ({ value: k, label: t(SORTS[k]) }))} />
                )}</Field>
            </FilterBar>

            <TotalTiles items={[
                { label: t('costs_total_tasks'), value: num(dueTasks) },
                {
                    label: t('costs_total_due'), value: money(totalDue),
                },
            ]} />

            <DataList
                caption={t('costs_tab_employee')}
                columns={columns}
                rows={sortedEntries}
                rowKey={rowKey}
                arrived={arrivals.arrived}
                card={e => (
                    <ListCard
                        title={task(e)}
                        status={badge(e)}
                        foot={pay(e)}
                        note={detail(e)}
                        details={[
                            { icon: UserIcon, text: person(e) },
                            { icon: CoinsIcon, text: <span>{amountIs}: <strong className="ui-num">{money(e.displayCost)}</strong></span> },
                            ...(advanced(e) ? [{ icon: WalletIcon, text: <span>{t('advances_from_advance')}: <span className="ui-num">{money(e.fromAdvance ?? 0)}</span></span> }] : []),
                        ]}
                    />
                )}
                footer={<Pager page={page} pageCount={totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, total, 'tasks')} />}
                empty={empty}
            />

            {payment && <TaskCostsPayBackDialog {...payment}
                onRecording={arrivals.own}
                onRecorded={() => { arrivals.saved(); router.refresh() }}
                onClose={() => setPayment(null)}
            />}
            {settling && <LegacyBalancePayDialog
                taskId={settling.taskId}
                title={settling.title}
                userId={settling.userId}
                name={settling.displayAssignee.name}
                amount={money(settling.displayCost)}
                onRecording={arrivals.own}
                onRecorded={() => { arrivals.saved(); router.refresh() }}
                onClose={() => setSettling(null)}
            />}
        </Page>
    )
}
