'use client'

import { useState } from 'react'
import { useLive } from '@/components/LiveUpdates'
import { CalendarBlankIcon, HourglassIcon, PlusIcon, ReceiptIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Button, DataList, EmptyState, ListCard, Page, PageHeader, Pager, pageInRange, StatusBadge, Tabs, TotalTiles, type Column } from '@/components/ui'
import { useViewer } from '@/lib/useCan'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useAddressPage, useAddressState } from '@/components/filters/useAddressState'
import { countOf } from '@/lib/plural'
import { dayLabel } from '@/lib/cash-advances'
import { STATUS_KEYS, statusTone, type ExpenseRow, type OwnTaskCost } from '@/lib/expenses'
import ExpenseDialog from './ExpenseDialog'
import OwnActions from './OwnActions'
import CostsHeader from '@/components/charges/CostsHeader'
import { fileHref } from '@/lib/stored-files'
import CostsTabs, { type CostsTab } from '@/components/charges/CostsTabs'
import { costNameOf, moneyIn, paidHow, useExpenses, whyRejected } from './shared'

type Tab = 'expenses' | 'tasks'

/**
 * My costs (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5, Expenses): the Costs
 * page for whoever adds their own expenses and sees nothing more there. Only
 * theirs: their task costs, and their expenses with what's waiting or approved
 * and what was paid back this month. One waiting may be changed or deleted
 * by whoever added it, Withdraw asking in place; a rejected one says why, and
 * who rejected it and when. Each list a page at a time, its totals summed by
 * the server over all of it (Codex on PR 460). Given the Costs page's other
 * tabs, it's the last of them, under the Costs header, for whoever sees
 * another tab but not Expenses (Codex on PR 460).
 */
export default function MyCosts({ tabs = [] }: { tabs?: CostsTab[] }) {
    const { t, locale } = useLanguage()
    const viewer = useViewer()
    const money = moneyIn(locale, t('egp'))
    // Kept in the address, so coming back finds the same tab and page.
    const [page, setPage] = useAddressPage()
    const [taskPage, setTaskPage] = useAddressPage('taskPage')
    const { data, failed, isLoading, isValidating, reload } = useExpenses(true, false, { page, taskPage })
    useLive('costs', () => { void reload() })
    const [tab, setTab] = useAddressState<Tab>('list', 'expenses', raw => raw === 'tasks')
    const [adding, setAdding] = useState(false)
    const [changing, setChanging] = useState<ExpenseRow | null>(null)

    const rows = data?.rows ?? []
    const pages = data?.pages ?? 1
    const taskPages = data?.taskCosts?.pages ?? 1
    useAdjustOnChange([pages], () => setPage(p => pageInRange(p, pages)))
    useAdjustOnChange([taskPages], () => setTaskPage(p => pageInRange(p, taskPages)))
    // What's owed is what waits and what's approved, of all of them, not this page's.
    const owed = data ? Number(data.totals.waiting.amount) + Number(data.totals.approved.amount) : 0
    const paid = data ? data.totals.paidThisMonth.amount : 0
    const viewerFor = { id: viewer?.id ?? '', name: viewer?.name ?? '' }

    const decided = (r: ExpenseRow) => r.decidedByName && r.decidedAt && (r.status === 'REJECTED' || r.status === 'APPROVED')
        ? t(r.status === 'REJECTED' ? 'expenses_rejected_by' : 'expenses_approved_by').replace('{name}', r.decidedByName).replace('{date}', dayLabel(r.decidedAt.slice(0, 10), locale))
        : null

    const badge = (r: ExpenseRow) => <StatusBadge tone={statusTone(r.status)}>{t(STATUS_KEYS[r.status])}</StatusBadge>
    const what = (r: ExpenseRow) => <>
        {costNameOf(r)}
        {r.status === 'REJECTED' && r.rejectionReason && <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div>}
        {decided(r) && <div className="ui-hint">{decided(r)}</div>}
        {paidHow(t, r, money, locale) && <div className="ui-hint">{paidHow(t, r, money, locale)}</div>}
    </>
    const receipt = (r: ExpenseRow) => r.receiptUrl
        ? <a href={fileHref(r.receiptUrl)} target="_blank" rel="noopener noreferrer">{t('expenses_receipt')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span></a>
        : <span className="ui-hint">{t('expenses_no_receipt')}</span>
    // Change and Delete, for one still waiting that they added.
    const actions = (r: ExpenseRow, place: 'row' | 'card') => r.mayChange || r.mayDelete ? <OwnActions expense={r} place={place} onChange={setChanging} onDone={reload} /> : null

    const expenseColumns: Column<ExpenseRow>[] = [
        { key: 'purpose', header: t('expenses_col_purpose'), cell: what },
        { key: 'date', header: t('expenses_col_date'), cell: r => <span className="ui-nowrap">{dayLabel(r.spentOn, locale)}</span> },
        { key: 'receipt', header: t('expenses_col_receipt'), cell: receipt },
        { key: 'amount', header: t('expenses_col_amount'), align: 'end', cell: r => <strong className="ui-nowrap ui-num">{money(r.amount)}</strong> },
        { key: 'status', header: t('expenses_col_status'), cell: badge },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell: r => actions(r, 'row') },
    ]
    const expenseCard = (r: ExpenseRow) => (
        <ListCard
            title={<bdi>{r.purpose}</bdi>}
            status={badge(r)}
            note={r.details || (r.status === 'REJECTED' && r.rejectionReason) ? <>
                {r.details && <div className="ui-hint"><bdi>{r.details}</bdi></div>}
                {r.status === 'REJECTED' && r.rejectionReason && <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div>}
            </> : undefined}
            details={[
                { icon: CalendarBlankIcon, text: <span>{dayLabel(r.spentOn, locale)} <strong className="ui-num">{money(r.amount)}</strong></span> },
                ...(decided(r) ? [{ icon: HourglassIcon, text: <span>{decided(r)}</span> }] : []),
                ...(r.receiptUrl ? [{ icon: ReceiptIcon, text: receipt(r) }] : []),
            ]}
            foot={actions(r, 'card') ?? undefined}
        />
    )

    const taskBadge = (c: OwnTaskCost) => <StatusBadge tone={c.paid ? 'good' : 'waiting'}>{t(c.paid ? 'my_costs_task_paid' : 'my_costs_task_to_pay')}</StatusBadge>
    const taskColumns: Column<OwnTaskCost>[] = [
        { key: 'task', header: t('my_costs_col_task'), cell: c => <bdi>{c.taskTitle}</bdi> },
        { key: 'date', header: t('expenses_col_date'), cell: c => <span className="ui-nowrap">{dayLabel(c.createdAt.slice(0, 10), locale)}</span> },
        { key: 'custody', header: t('my_costs_col_from_custody'), align: 'end', cell: c => Number(c.fromAdvance) > 0 ? <span className="ui-nowrap ui-num">{money(c.fromAdvance)}</span> : null },
        { key: 'amount', header: t('expenses_col_amount'), align: 'end', cell: c => <strong className="ui-nowrap ui-num">{money(c.amount)}</strong> },
        { key: 'status', header: t('expenses_col_status'), cell: taskBadge },
    ]
    const taskCard = (c: OwnTaskCost) => (
        <ListCard
            title={c.taskTitle}
            status={taskBadge(c)}
            details={[
                { icon: CalendarBlankIcon, text: <span>{dayLabel(c.createdAt.slice(0, 10), locale)} <strong className="ui-num">{money(c.amount)}</strong></span> },
                ...(Number(c.fromAdvance) > 0 ? [{ icon: ReceiptIcon, text: <span>{t('my_costs_from_custody').replace('{amount}', money(c.fromAdvance))}</span> }] : []),
            ]}
        />
    )

    const addButton = data ? <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('expenses_add')}</Button> : undefined

    return (
        <Page>
            {tabs.length > 1
                ? <>
                    <CostsHeader action={addButton} />
                    <CostsTabs current="mine" tabs={tabs} />
                </>
                : <PageHeader title={t('my_costs_title')} subtitle={t('my_costs_subtitle')} action={addButton} />}
            <Tabs<Tab>
                label={t('my_costs_tabs_label')}
                idPrefix="my-costs"
                value={tab}
                onChange={setTab}
                items={[
                    { value: 'expenses', label: t('costs_tab_expenses'), controls: 'my-costs-panel' },
                    { value: 'tasks', label: t('my_costs_tab_tasks'), controls: 'my-costs-panel' },
                ]}
            />
            <div role="tabpanel" id="my-costs-panel" aria-labelledby={`my-costs-${tab}`} className="ui-tab-panel">
                {failed
                    ? <div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={t('expenses_load_failed')} action={<Button busy={isValidating} onClick={reload}>{t('try_again')}</Button>} /></div>
                    : isLoading || !data
                        ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('expenses_loading')} /></div>
                        : tab === 'expenses'
                            ? <>
                                <TotalTiles items={[
                                    { label: t('expenses_total_owed'), value: money(owed) },
                                    { label: t('expenses_total_paid_month'), value: money(paid) },
                                ]} />
                                <DataList caption={t('costs_tab_expenses')} columns={expenseColumns} rows={rows} rowKey={r => r.id} card={expenseCard}
                                    empty={<EmptyState icon={ReceiptIcon} title={t('expenses_none')} />}
                                    footer={data.total > 0 ? <Pager page={data.page} pageCount={pages} onPage={setPage} summary={countOf(t, locale, data.total, 'expenses')} /> : undefined} />
                            </>
                            : <>
                                {data.taskCosts && <TotalTiles items={[
                                    { label: t('my_costs_task_outstanding'), value: money(data.taskCosts.totals.outstanding) },
                                    { label: t('my_costs_task_recorded_month'), value: money(data.taskCosts.totals.recordedThisMonth) },
                                ]} />}
                                <DataList caption={t('my_costs_tab_tasks')} columns={taskColumns} rows={data.taskCosts?.rows ?? []} rowKey={c => c.id} card={taskCard}
                                    empty={<EmptyState icon={ReceiptIcon} title={t('my_costs_no_task_costs')} />}
                                    footer={data.taskCosts && data.taskCosts.total > 0 ? <Pager page={data.taskCosts.page} pageCount={taskPages} onPage={setTaskPage} summary={countOf(t, locale, data.taskCosts.total, 'rows')} /> : undefined} />
                            </>}
            </div>

            {data && (adding || changing) && (
                <ExpenseDialog
                    open
                    editing={changing}
                    rule={data.rule}
                    today={data.today}
                    people={[]}
                    namesFromList={data.namesFromList}
                    viewer={viewerFor}
                    onClose={() => { setAdding(false); setChanging(null) }}
                    onSaved={reload}
                />
            )}
        </Page>
    )
}
