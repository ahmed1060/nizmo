'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { CircleDashedIcon, PlusIcon, ReceiptIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import { useViewer } from '@/lib/useCan'
import { fetcher } from '@/lib/swr-fetcher'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useBusyAction } from '@/lib/useBusyAction'
import { clientName } from '@/lib/client-list'
import { fill } from '@/components/attendance-calendar/fill'
import { personName } from '@/lib/names'
import { countOf } from '@/lib/plural'
import type { TranslationKey } from '@/lib/translations'
import { dayLabel } from '@/lib/cash-advances'
import { amountOf, EXPENSE_REASON_MAX, EXPENSE_RECEIPT_ACCEPT, reasonOf, receiptNeeded, type ReceiptRule } from '@/lib/expenses'
import { RECEIPTS_FOLDER } from '@/lib/task-costs'
import { CLIENT_EXPENSE_STATUSES, type ClientExpenseList, type ClientExpenseRow, type ClientExpenseCorrection, type ClientExpenseStatus } from '@/lib/client-expenses'
import { Button, DataList, Dialog, EmptyState, Field, FilePicker, FilterBar, ItemTitle, ListCard, Page, Pager, SearchInput, Select, StatusBadge, TextArea, TextInput, TotalTiles, type Column } from '@/components/ui'
import CostsHeader from '@/components/charges/CostsHeader'
import CostsTabs, { type CostsTab } from '@/components/charges/CostsTabs'
import ExpenseDialog from './ExpenseDialog'
import { AddFeeButton, ClientFeeDialog, ClientFeesSection, useClientFees } from './ClientFees'
import { mayKeepClientFees } from '@/lib/client-fees'
import type { ClientFeeRow } from '@/lib/client-fees'
import type { Actor } from '@/lib/permissions/can'
import { moneyIn, refusalWords } from './shared'

type Decision = 'approve' | 'correct' | 'collect' | 'uncollect'

const STATUS_WORDS = { pending: 'client_expense_pending', posted: 'client_expense_posted', issued: 'client_expense_issued' } as const

/**
 * The newest correction of a posted row, as a line under what it was for
 * (canvas KwRyaaZ6ZfZ7yeWRRX5TAf): what changed, then the reason given.
 */
function correctionLine(change: ClientExpenseCorrection['details'], t: (key: TranslationKey) => string, money: (n: number) => string) {
    const amount = change.previousAmount !== change.amount
    const fee = change.previousFee !== change.fee
    // Neither changed: a correction that only added the receipt asked for.
    const key = amount && fee ? 'client_expense_corrected_both' : fee ? 'client_expense_corrected_fee' : amount ? 'client_expense_corrected_amount' : 'client_expense_corrected_receipt'
    return t(key)
        .replace('{oldAmount}', money(Number(change.previousAmount))).replace('{amount}', money(Number(change.amount)))
        .replace('{oldFee}', money(Number(change.previousFee))).replace('{fee}', money(Number(change.fee)))
}

export default function ClientExpensesTab({ tabs, waiting, expenseId, linkedCompanyId }: {
    tabs: CostsTab[]; waiting: number; expenseId?: string; linkedCompanyId?: string
}) {
    const { t, locale } = useLanguage()
    const { selectedCompanyId } = useCompany()
    const viewer = useViewer()
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const companyId = linkedCompanyId || selectedCompanyId
    const [page, setPage] = useState(1)
    const [status, setStatus] = useState<ClientExpenseStatus | 'all'>('all')
    const [query, setQuery] = useState('')
    const [search, setSearch] = useState('')
    const [form, setForm] = useState<'add' | ClientExpenseRow | null>(null)
    const [decision, setDecision] = useState<{ row: ClientExpenseRow; command: Decision } | null>(null)
    const [history, setHistory] = useState<ClientExpenseRow | null>(null)
    const [feeForm, setFeeForm] = useState<'add' | ClientFeeRow | null>(null)
    // The search is sent once typing pauses, not on every key, as on the other Costs tabs.
    useEffect(() => {
        if (query.trim() === search) return
        const timer = setTimeout(() => { setSearch(query.trim()); setPage(1) }, 400)
        return () => clearTimeout(timer)
    }, [query, search])
    useAdjustOnChange([companyId, expenseId], () => { setPage(1); setStatus('all'); setQuery(''); setSearch(''); setForm(null); setDecision(null); setHistory(null); setFeeForm(null) })
    const params = new URLSearchParams({ page: String(page) })
    if (companyId && superAdmin) params.set('companyId', companyId)
    if (expenseId) params.set('expense', expenseId)
    if (status !== 'all') params.set('status', status)
    if (search) params.set('q', search)
    const filtersOn = status !== 'all' ? 1 : 0
    const filtered = filtersOn > 0 || !!search
    const reset = () => { setQuery(''); setSearch(''); setStatus('all'); setPage(1) }
    const ready = !!viewer && (!superAdmin || !!companyId)
    const { data, error, isLoading, mutate } = useSWR<{ data: ClientExpenseList & { today: string } }>(ready ? `/api/client-expenses?${params}` : null, fetcher)
    const list = data?.data
    // Recurring fees (§7.61): for whoever records client expenses or approves fees.
    const keepsFees = !!viewer && mayKeepClientFees(viewer as Actor)
    const { fees, reload: reloadFees } = useClientFees(keepsFees, companyId, superAdmin)
    const money = moneyIn(locale, t('egp'))
    const refresh = () => { void mutate(); reloadFees() }
    // Under what it was for, in the table and on a phone's card alike: its details,
    // then the newest correction with its reason.
    const underPurpose = (row: ClientExpenseRow) => <>
        {row.details && <div className="ui-item-detail">{row.details}</div>}
        {(row.recordedBy || row.fromSchedule) && <div className="ui-item-detail"><span>{row.recordedBy
            ? fill(t('advances_recorded_by'), { name: <bdi>{personName(row.recordedBy, locale)}</bdi> })
            : t('client_fee_system')}</span></div>}
        {row.lastCorrection && <div className="ui-item-detail">
            {correctionLine(row.lastCorrection, t, money)} <bdi>{row.lastCorrection.reason}</bdi>
        </div>}
    </>
    const columns: Column<ClientExpenseRow>[] = [
        { key: 'date', header: t('expenses_date'), cell: row => dayLabel(row.spentOn, locale) },
        { key: 'purpose', header: t('expenses_purpose'), cell: row => <>
            <ItemTitle title={<bdi>{row.purpose}</bdi>} />
            {underPurpose(row)}
            {row.fromSchedule && <StatusBadge tone="neutral">{t('client_fee_badge')}</StatusBadge>}
        </> },
        { key: 'client', header: t('statement_client'), cell: row => <bdi>{clientName(row.client, locale)}</bdi> },
        { key: 'amount', header: t('client_expense_col_expense'), cell: row => row.fromSchedule ? '—' : money(Number(row.amount)) },
        { key: 'fee', header: t('client_expense_col_fee'), cell: row => money(Number(row.fee)) },
        { key: 'total', header: t('client_expense_charged'), cell: row => money(Number(row.amount) + Number(row.fee)) },
        { key: 'state', header: t('status'), cell: row => <StatusBadge tone={row.collectedAt ? 'good' : row.issuedAt ? 'progress' : row.approvedAt ? 'good' : 'waiting'}>
            {t(row.collectedAt ? 'charges_status_collected' : row.issuedAt ? 'client_expense_issued' : row.approvedAt ? 'client_expense_posted' : 'client_expense_pending')}
        </StatusBadge> },
        { key: 'actions', header: t('audit_actions'), cell: row => <div className="ui-card-actions">
            {row.statement && <Link href={`/dashboard/clients/${encodeURIComponent(row.client.id)}/statement?${new URLSearchParams({ issued: row.statement.id })}`}>
                {t('client_expense_on_statement').replace('{n}', row.statement.number.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))}
            </Link>}
            {row.receiptUrl && <a href={row.receiptUrl} target="_blank" rel="noreferrer">{t('expenses_receipt')}</a>}
            {row.mayEdit && <Button size="sm" onClick={() => setForm(row)}>{t('edit')}</Button>}
            {row.mayApprove && <Button size="sm" variant="primary" onClick={() => setDecision({ row, command: 'approve' })}>{t('client_expense_approve')}</Button>}
            {row.mayCorrect && <Button size="sm" onClick={() => setDecision({ row, command: 'correct' })}>{t('client_expense_correct')}</Button>}
            {row.mayCollect && <Button size="sm" onClick={() => setDecision({ row, command: row.collectedAt ? 'uncollect' : 'collect' })}>
                {t(row.collectedAt ? 'charges_mark_uncollected' : 'charges_mark_collected')}
            </Button>}
            {row.maySeeHistory && <Button size="sm" onClick={() => setHistory(row)}>{t('history')}</Button>}
        </div> },
    ]

    return <Page>
        <CostsHeader action={(list?.records && list.clients.length > 0) || (fees && fees.clients.length > 0) ? <>
            {fees && fees.clients.length > 0 && <AddFeeButton onClick={() => setFeeForm('add')} />}
            {list?.records && list.clients.length > 0 && <Button variant="primary" icon={PlusIcon} onClick={() => setForm('add')}>{t('client_expense_add')}</Button>}
        </> : null} />
        <CostsTabs current="client-expenses" tabs={tabs} waiting={waiting} />
        {expenseId && <Link href="/dashboard/costs?tab=client-expenses">{t('client_expenses_title')}</Link>}
        {list && <TotalTiles items={[
            { label: t('client_expense_pending'), value: money(Number(list.totals.pending.amount)), note: countOf(t, locale, list.totals.pending.count, 'expenses') },
            { label: t('client_expenses_total_posted'), value: money(Number(list.totals.posted.amount)), note: countOf(t, locale, list.totals.posted.count, 'expenses') },
            { label: t('client_expenses_total_issued_year'), value: money(Number(list.totals.issuedThisYear.amount)), note: countOf(t, locale, list.totals.issuedThisYear.count, 'expenses') },
        ]} />}
        {!expenseId && (!superAdmin || !!companyId) && <FilterBar
            search={<Field label={t('client_expenses_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('client_expenses_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
            activeCount={filtersOn}
            onReset={filtered || query ? reset : undefined}
        >
            <Field label={t('expenses_filter_status')} hideLabel>{p => (
                <Select {...p} icon={CircleDashedIcon} value={status} onChange={e => { setStatus(e.target.value as ClientExpenseStatus | 'all'); setPage(1) }} options={[
                    { value: 'all', label: t('expenses_status_all') },
                    ...CLIENT_EXPENSE_STATUSES.map(s => ({ value: s, label: t(STATUS_WORDS[s]) })),
                ]} />
            )}</Field>
        </FilterBar>}
        {fees && !expenseId && <ClientFeesSection fees={fees} onEdit={row => setFeeForm(row)} onChanged={refresh} />}
        <div>
            {superAdmin && !companyId
                ? <EmptyState icon={ReceiptIcon} title={t('client_expense_choose_company')} />
                : error
                    ? <EmptyState icon={ReceiptIcon} title={t('doc_load_failed')} action={<Button onClick={refresh}>{t('try_again')}</Button>} />
                    : isLoading || !list
                        ? <p role="status">{t('loading')}</p>
                        : list.rows.length
                            ? <DataList caption={t('client_expenses_title')} rows={list.rows} rowKey={row => row.id} columns={columns}
                                tone={row => row.id === expenseId ? 'selected' : undefined}
                                card={row => <ListCard title={<bdi>{row.purpose}</bdi>} note={<>
                                    {underPurpose(row)}
                                    {columns.filter(column => column.key !== 'purpose' && column.key !== 'actions').map(column => (
                                        <div key={column.key}><span className="ui-hint">{column.header} </span>{column.cell(row)}</div>
                                    ))}
                                </>} foot={columns.at(-1)?.cell(row)} />} />
                            : filtered
                                ? <EmptyState icon={ReceiptIcon} title={t('client_expenses_none_found')} action={<Button variant="quiet" onClick={reset}>{t('ui_reset_filters')}</Button>} />
                                : <EmptyState icon={ReceiptIcon} title={t('client_expenses_empty')} />}
            {!!list && list.pages > 1 && <Pager page={page} pageCount={list.pages} onPage={setPage} />}
        </div>
        {form && list && <ExpenseDialog key={form === 'add' ? 'add' : form.id} open editing={form === 'add' ? null : form}
            today={list.today} rule={list.rule} namesFromList={list.namesFromList} people={[]} viewer={{ id: viewer?.id ?? '', name: '' }}
            companyId={companyId} clientExpense={form === 'add' ? { clients: list.clients } : {
                clients: list.clients.some(client => client.id === form.client.id) ? list.clients : [form.client, ...list.clients],
                clientId: form.client.id, fee: form.fee,
            }}
            onClose={() => setForm(null)} onSaved={refresh} />}
        {feeForm && fees && <ClientFeeDialog key={feeForm === 'add' ? 'add' : feeForm.id} editing={feeForm === 'add' ? null : feeForm}
            fees={fees} namesFromList={list?.namesFromList ?? false} companyId={companyId}
            onClose={() => setFeeForm(null)} onSaved={refresh} />}
        {history && <CorrectionHistory row={history} onClose={() => setHistory(null)} />}
        {decision && list && <DecideClientExpense key={decision.row.id} {...decision} rule={list.rule} onClose={() => setDecision(null)} onSaved={refresh} />}
    </Page>
}

function DecideClientExpense({ row, command, rule, onClose, onSaved }: {
    row: ClientExpenseRow; command: Decision; rule: ReceiptRule; onClose: () => void; onSaved: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const [amount, setAmount] = useState(row.amount)
    const [fee, setFee] = useState(row.fee)
    const [reason, setReason] = useState('')
    const [receipt, setReceipt] = useState<File | null>(null)
    const [uploaded, setUploaded] = useState<{ file: File; url: string } | null>(null)
    // A recurring fee's row has no expense, only its fee (§7.61).
    const a = amountOf(amount, { allowZero: row.fromSchedule })
    const f = amountOf(fee, { allowZero: true })
    const valid = 'amount' in a && 'amount' in f
    const correct = command === 'correct'
    const needsReceipt = correct && !row.fromSchedule && !row.receiptUrl && 'amount' in a && receiptNeeded(rule, a.amount)
    const label = t(({ approve: 'client_expense_approve', correct: 'save', collect: 'charges_mark_collected', uncollect: 'charges_mark_uncollected' } as const)[command])
    const title = command === 'approve' ? t('client_expense_approve') : correct ? t('client_expense_correct') : label
    const save = () => void action.run('decision', async () => {
        try {
            let receiptUrl = null
            if (receipt && uploaded?.file === receipt) receiptUrl = uploaded.url
            else if (receipt) {
                const form = new FormData()
                form.append('file', receipt)
                form.append('folder', RECEIPTS_FOLDER)
                const res = await fetch('/api/upload', { method: 'POST', body: form })
                const result = await res.json().catch(() => null)
                if (!res.ok || typeof result?.data?.url !== 'string') {
                    showToast(t('expenses_receipt_upload_failed'), 'error')
                    return
                }
                receiptUrl = result.data.url as string
                setUploaded({ file: receipt, url: receiptUrl })
            }
            const response = await fetch(`/api/client-expenses/${encodeURIComponent(row.id)}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ command, amount, fee, reason, receiptUrl, seenAt: row.updatedAt }),
            })
            if (!response.ok) {
                showToast((await refusalWords(response, t)).text, 'error')
                onSaved()
                return
            }
            onSaved()
            onClose()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    })
    return <Dialog open title={title} onClose={() => { if (!action.running) onClose() }} actions={<>
        <Button disabled={action.running} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" busy={action.running} disabled={!valid || (correct && !reasonOf(reason)) || (needsReceipt && !receipt)} onClick={save}>{label}</Button>
    </>}>
        <p><bdi>{row.purpose}</bdi></p>
        <p className="ui-hint"><bdi>{clientName(row.client, locale)}</bdi></p>
        {correct && <>
            {!row.fromSchedule && <Field label={t('expenses_amount')}>{p => <TextInput {...p} value={amount} inputMode="decimal" onChange={e => setAmount(e.target.value)} />}</Field>}
            <Field label={t('client_expense_fee')}>{p => <TextInput {...p} value={fee} inputMode="decimal" onChange={e => setFee(e.target.value)} />}</Field>
            {correct && !row.receiptUrl && !row.fromSchedule && <FilePicker label={t('expenses_receipt_attach')}
                hint={receipt?.name ?? (needsReceipt ? t('client_expense_correction_receipt') : t('expenses_receipt_pick_hint'))}
                accept={EXPENSE_RECEIPT_ACCEPT} multiple={false} disabled={action.running} onFiles={files => setReceipt(files[0] ?? null)} />}
            <Field label={t('client_expense_correction_reason')}>{p => <TextArea {...p} maxLength={EXPENSE_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} />}</Field>
        </>}
        {valid && <p>{t('client_expense_charge_total').replace('{amount}', moneyIn(locale, t('egp'))(a.amount + f.amount))}</p>}
    </Dialog>
}

function CorrectionHistory({ row, onClose }: { row: ClientExpenseRow; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const { data, error } = useSWR<{ data: ClientExpenseCorrection[] }>(
        `/api/client-expenses/${encodeURIComponent(row.id)}`, fetcher,
    )
    const money = moneyIn(locale, t('egp'))
    // Only a list to read: without a Close button it had no way out but
    // Escape, which a phone hasn't got, so it stayed open over the page.
    return <Dialog open title={t('history')} onClose={onClose} actions={<Button onClick={onClose}>{t('close')}</Button>}>
        {error ? <p role="alert">{t('doc_load_failed')}</p> : !data ? <p role="status">{t('loading')}</p>
            : !data.data.length ? <p>{t('client_expense_no_corrections')}</p>
            : <ul>{data.data.map(log => <li key={log.id}>
                {log.reviewer && <bdi>{personName(log.reviewer, locale)}</bdi>}{' '}
                <time dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}</time>
                <p>{t('client_expense_correction_change')
                    .replace('{oldAmount}', money(Number(log.details.previousAmount))).replace('{amount}', money(Number(log.details.amount)))
                    .replace('{oldFee}', money(Number(log.details.previousFee))).replace('{fee}', money(Number(log.details.fee)))}</p>
                <p><bdi>{log.details.reason}</bdi></p>
            </li>)}</ul>}
    </Dialog>
}
