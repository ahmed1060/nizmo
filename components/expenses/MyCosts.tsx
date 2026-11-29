'use client'

import { useState } from 'react'
import { CalendarBlankIcon, HourglassIcon, PencilSimpleIcon, PlusIcon, ReceiptIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, DataList, EmptyState, ListCard, Page, PageHeader, StatusBadge, Tabs, TotalTiles, type Column } from '@/components/ui'
import { useViewer } from '@/lib/useCan'
import { dayLabel } from '@/lib/cash-advances'
import { STATUS_KEYS, statusTone, type ExpenseRow, type OwnTaskCost } from '@/lib/expenses'
import { useBusyAction } from '@/lib/useBusyAction'
import ExpenseDialog from './ExpenseDialog'
import { moneyIn, refusalWords, useExpenses, whyRejected } from './shared'

type Tab = 'expenses' | 'tasks'

/**
 * My costs (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5, Expenses): the Costs
 * page for whoever adds their own expenses and sees nothing more there. Only
 * theirs: their task costs, and their expenses with what's waiting or approved
 * and what was paid back this month. One waiting may be changed or withdrawn
 * by whoever added it, Withdraw asking in place; a rejected one says why, and
 * who rejected it and when.
 */
export default function MyCosts() {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const viewer = useViewer()
    const money = moneyIn(locale, t('egp'))
    const { data, failed, isLoading, isValidating, reload } = useExpenses(true, false)
    const [tab, setTab] = useState<Tab>('expenses')
    const [adding, setAdding] = useState(false)
    const [changing, setChanging] = useState<ExpenseRow | null>(null)
    const [asking, setAsking] = useState<string | null>(null)
    const action = useBusyAction()

    const rows = data?.rows ?? []
    const owed = rows.filter(r => r.status === 'WAITING' || r.status === 'APPROVED').reduce((a, r) => a + Number(r.amount), 0)
    const paid = rows.filter(r => r.status === 'PAID' && r.decidedAt?.slice(0, 7) === data?.today.slice(0, 7)).reduce((a, r) => a + Number(r.amount), 0)
    const viewerFor = { id: viewer?.id ?? '', name: viewer?.name ?? '' }

    const withdraw = async (r: ExpenseRow) => {
        const res = await fetch(`/api/expenses/${encodeURIComponent(r.id)}`, { method: 'DELETE' }).catch(() => null)
        setAsking(null)
        if (!res) { showToast(t('error_generic'), 'error'); return }
        if (!res.ok) { showToast((await refusalWords(res, t)).text, 'error'); reload(); return }
        showToast(t('expenses_withdrawn_toast'), 'success')
        reload()
    }

    const decided = (r: ExpenseRow) => r.decidedByName && r.decidedAt && (r.status === 'REJECTED' || r.status === 'APPROVED')
        ? t(r.status === 'REJECTED' ? 'expenses_rejected_by' : 'expenses_approved_by').replace('{name}', r.decidedByName).replace('{date}', dayLabel(r.decidedAt.slice(0, 10), locale))
        : null

    const badge = (r: ExpenseRow) => <StatusBadge tone={statusTone(r.status)}>{t(STATUS_KEYS[r.status])}</StatusBadge>
    const what = (r: ExpenseRow) => <>
        <span><bdi>{r.purpose}</bdi></span>
        {r.status === 'REJECTED' && r.rejectionReason && <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div>}
        {decided(r) && <div className="ui-hint">{decided(r)}</div>}
    </>
    const receipt = (r: ExpenseRow) => r.receiptUrl
        ? <a href={r.receiptUrl} target="_blank" rel="noopener noreferrer">{t('expenses_receipt')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span></a>
        : <span className="ui-hint">{t('expenses_no_receipt')}</span>
    // Change and Withdraw, for one still waiting that they added; Withdraw asks in place. The
    // table's row and the phone's card are both drawn, one shown, so each question has its own id.
    const actions = (r: ExpenseRow, place: 'row' | 'card') => r.mayChange && (asking === r.id
        ? (
            <div role="alertdialog" aria-labelledby={`withdraw-${place}-${r.id}`} className="ui-inline-confirm">
                <strong id={`withdraw-${place}-${r.id}`}>{t('expenses_withdraw_question')}</strong>
                <span className="ui-hint">{t('expenses_withdraw_hint')}</span>
                <span className="ui-row-actions">
                    <Button size="sm" onClick={() => setAsking(null)} disabled={action.running}>{t('expenses_keep')}</Button>
                    <Button size="sm" variant="danger" busy={action.running} onClick={() => { void action.run('withdraw', () => withdraw(r)) }}>{t('expenses_withdraw')}</Button>
                </span>
            </div>
        )
        : (
            <span className="ui-row-actions">
                <Button size="sm" variant="quiet" icon={PencilSimpleIcon} onClick={() => setChanging(r)}>{t('expenses_change')}</Button>
                <Button size="sm" variant="quiet" onClick={() => setAsking(r.id)}>{t('expenses_withdraw')}</Button>
            </span>
        ))

    const expenseColumns: Column<ExpenseRow>[] = [
        { key: 'purpose', header: t('expenses_col_purpose'), cell: what },
        { key: 'date', header: t('expenses_col_date'), cell: r => <span className="ui-nowrap">{dayLabel(r.spentOn, locale)}</span> },
        { key: 'receipt', header: t('expenses_col_receipt'), cell: receipt },
        { key: 'amount', header: t('expenses_col_amount'), align: 'end', cell: r => <strong className="ui-nowrap ui-num">{money(r.amount)}</strong> },
        { key: 'status', header: t('expenses_col_status'), cell: badge },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell: r => actions(r, 'row') || null },
    ]
    const expenseCard = (r: ExpenseRow) => (
        <ListCard
            title={<bdi>{r.purpose}</bdi>}
            status={badge(r)}
            note={r.status === 'REJECTED' && r.rejectionReason ? <div className="ui-error">{whyRejected(t, r.rejectionReason)}</div> : undefined}
            details={[
                { icon: CalendarBlankIcon, text: <span>{dayLabel(r.spentOn, locale)} <strong className="ui-num">{money(r.amount)}</strong></span> },
                ...(decided(r) ? [{ icon: HourglassIcon, text: <span>{decided(r)}</span> }] : []),
                ...(r.receiptUrl ? [{ icon: ReceiptIcon, text: receipt(r) }] : []),
            ]}
            foot={actions(r, 'card') || undefined}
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

    return (
        <Page>
            <PageHeader
                title={t('my_costs_title')}
                subtitle={t('my_costs_subtitle')}
                action={data ? <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('expenses_add')}</Button> : undefined}
            />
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
                                    empty={<EmptyState icon={ReceiptIcon} title={t('expenses_none')} />} />
                            </>
                            : <DataList caption={t('my_costs_tab_tasks')} columns={taskColumns} rows={data.taskCosts} rowKey={c => c.id} card={taskCard}
                                empty={<EmptyState icon={ReceiptIcon} title={t('my_costs_no_task_costs')} />} />}
            </div>

            {data && (adding || changing) && (
                <ExpenseDialog
                    open
                    editing={changing}
                    rule={data.rule}
                    today={data.today}
                    people={[]}
                    viewer={viewerFor}
                    onClose={() => { setAdding(false); setChanging(null) }}
                    onSaved={reload}
                />
            )}
        </Page>
    )
}
