'use client'

import { useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import {
    ArrowUUpLeftIcon, CheckCircleIcon, CircleDashedIcon, ClockCounterClockwiseIcon, FileTextIcon, NotePencilIcon, PaperclipIcon, PencilSimpleIcon, PlusIcon, ReceiptIcon, TrashIcon,
} from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import { useViewer } from '@/lib/useCan'
import { fetcher } from '@/lib/swr-fetcher'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import { PeriodSelect } from '@/components/filters/PeriodSelect'
import { isFilterPeriod } from '@/lib/appraisal-period'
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
import { Button, ConfirmDialog, DataList, Dialog, EmptyState, Field, FilePicker, FilterBar, ItemTitle, ListCard, Page, Pager, pageInRange, RowMenu, SearchInput, Select, StatusBadge, TextArea, TextInput, TotalTiles, useFileWindow, type Column, type MenuItem } from '@/components/ui'
import CostsHeader from '@/components/charges/CostsHeader'
import CostsTabs, { type CostsTab } from '@/components/charges/CostsTabs'
import ExpenseDialog from './ExpenseDialog'
import { AddFeeButton, ClientFeeDialog, ClientFeesSection, useClientFees } from './ClientFees'
import { feesWaiting, mayKeepClientFees } from '@/lib/client-fees'
import { mayDeleteWaitingCosts } from '@/lib/waiting-costs'
import type { ClientFeeRow } from '@/lib/client-fees'
import type { Actor } from '@/lib/permissions/can'
import { moneyIn, refusalWords } from './shared'
import { shownFileName } from '@/lib/file-kind'
import { sendProblem, smallerFile } from '@/lib/smaller-file'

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
    const { showToast } = useToast()
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const companyId = linkedCompanyId || selectedCompanyId
    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    const [page, setPage] = useAddressPage()
    const [status, setStatus] = useAddressState<ClientExpenseStatus | 'all'>('status', 'all', raw => CLIENT_EXPENSE_STATUSES.some(s => s === raw))
    const { query, setQuery, search, clearSearch } = useAddressSearch('search', setPage)
    const [approved, setApproved] = useAddressState<string>('approved', '', isFilterPeriod)
    // The recurring fees waiting for approval alone, which Home's number opens (LATER_CHANGES_PLAN.md §7.74).
    const [feesPicked, setFeesPicked] = useAddressState<'pending' | ''>('fees', '', raw => raw === 'pending')
    const [form, setForm] = useState<'add' | ClientExpenseRow | null>(null)
    const [decision, setDecision] = useState<{ row: ClientExpenseRow; command: Decision } | null>(null)
    const [history, setHistory] = useState<ClientExpenseRow | null>(null)
    const [deleting, setDeleting] = useState<ClientExpenseRow | null>(null)
    const [feeForm, setFeeForm] = useState<'add' | ClientFeeRow | null>(null)
    const { openFile, fileWindow } = useFileWindow()
    const startAfresh = () => { setPage(1); setStatus('all'); setApproved(''); setFeesPicked(''); clearSearch(); setForm(null); setDecision(null); setHistory(null); setDeleting(null); setFeeForm(null) }
    useCompanyChange(companyId, startAfresh)
    useAdjustOnChange([expenseId], startAfresh)
    const params = new URLSearchParams({ page: String(page) })
    if (companyId && superAdmin) params.set('companyId', companyId)
    if (expenseId) params.set('expense', expenseId)
    if (status !== 'all') params.set('status', status)
    if (search) params.set('q', search)
    if (approved) params.set('approved', approved)
    const filtersOn = (status !== 'all' ? 1 : 0) + (approved ? 1 : 0)
    const filtered = filtersOn > 0 || !!search
    const reset = () => { clearSearch(); setStatus('all'); setApproved(''); setFeesPicked(''); setPage(1) }
    const ready = !!viewer && (!superAdmin || !!companyId)
    const { data, error, isLoading, mutate } = useSWR<{ data: ClientExpenseList & { today: string } }>(ready ? `/api/client-expenses?${params}` : null, fetcher)
    const list = data?.data
    // Fewer pages than the one shown, as when its only row is deleted: the last there is (Codex on PR 588).
    const pages = list?.pages
    useAdjustOnChange([pages], () => { if (pages !== undefined) setPage(p => pageInRange(p, pages)) })
    // Recurring fees (§7.61): for whoever records client expenses or approves
    // fees, and those pending for whoever may delete them (§7.66).
    const seesFees = !!viewer && (mayKeepClientFees(viewer as Actor) || mayDeleteWaitingCosts(viewer as Actor))
    const { fees, failed: feesFailed, reload: reloadFees } = useClientFees(seesFees, companyId, superAdmin)
    // Those alone: the expenses and what narrows them aren't drawn.
    const feesOnly = seesFees && ready && !expenseId && feesPicked === 'pending'
    const waitingFees = fees && feesOnly ? { ...fees, rows: feesWaiting(fees) } : null
    const money = moneyIn(locale, t('egp'))
    const refresh = () => { void mutate(); reloadFees() }
    // Before it's approved (§7.66), as the list showed it: changed or approved meanwhile, it's refused, and the list is drawn again.
    const remove = async (row: ClientExpenseRow) => {
        const res = await fetch(`/api/client-expenses/${encodeURIComponent(row.id)}`, {
            method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seenAt: row.updatedAt }),
        }).catch(() => null)
        setDeleting(null)
        if (!res) { showToast(t('error_generic'), 'error'); return }
        if (res.ok) showToast(t('expenses_deleted_toast'), 'success')
        else showToast((await refusalWords(res, t)).text, 'error')
        refresh()
    }
    // Under what it was for, in the table and on a phone's card alike: whose it is, its
    // details, who recorded it, then the newest correction with its reason.
    const underPurpose = (row: ClientExpenseRow) => <>
        <div className="ui-item-detail"><bdi>{clientName(row.client, locale)}</bdi></div>
        {row.details && <div className="ui-item-detail">{row.details}</div>}
        {row.fromSchedule && <div className="ui-item-detail">{t('client_fee_badge')}</div>}
        {row.recordedBy && <div className="ui-item-detail"><span>{fill(t('advances_recorded_by'), { name: <bdi>{personName(row.recordedBy, locale)}</bdi> })}</span></div>}
        {row.lastCorrection && <div className="ui-item-detail">
            {correctionLine(row.lastCorrection, t, money)} <bdi>{row.lastCorrection.reason}</bdi>
        </div>}
    </>
    const plain = (amount: string) => Number(amount).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const charged = (row: ClientExpenseRow) => <span className="ui-nowrap">{money(Number(row.amount) + Number(row.fee))}</span>
    const state = (row: ClientExpenseRow) => <StatusBadge tone={row.collectedAt ? 'good' : row.issuedAt ? 'progress' : row.approvedAt ? 'good' : 'waiting'}>
        {t(row.collectedAt ? 'charges_status_collected' : row.issuedAt ? 'client_expense_issued' : row.approvedAt ? 'client_expense_posted' : 'client_expense_pending')}
    </StatusBadge>
    // Approving is the one button on a row; the rest are in its menu, so every row fits.
    const menu = (row: ClientExpenseRow): MenuItem[] => {
        const statement = row.statement
        const receipt = row.receiptUrl
        return [
            ...(statement ? [{ key: 'statement', icon: FileTextIcon, label: t('client_expense_on_statement').replace('{n}', statement.number.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')),
                href: `/dashboard/clients/${encodeURIComponent(row.client.id)}/statement?${new URLSearchParams({ issued: statement.id })}` }] : []),
            ...(receipt ? [{ key: 'receipt', icon: PaperclipIcon, label: t('expenses_receipt'), onSelect: () => { openFile(receipt, t('expenses_receipt')) } }] : []),
            ...(row.mayEdit ? [{ key: 'edit', icon: PencilSimpleIcon, label: t('edit'), onSelect: () => setForm(row) }] : []),
            ...(row.mayCorrect ? [{ key: 'correct', icon: NotePencilIcon, label: t('client_expense_correct'), onSelect: () => setDecision({ row, command: 'correct' }) }] : []),
            ...(row.mayCollect ? [{ key: 'collect', icon: row.collectedAt ? ArrowUUpLeftIcon : CheckCircleIcon, label: t(row.collectedAt ? 'charges_mark_uncollected' : 'charges_mark_collected'),
                onSelect: () => setDecision({ row, command: row.collectedAt ? 'uncollect' : 'collect' }) }] : []),
            ...(row.maySeeHistory ? [{ key: 'history', icon: ClockCounterClockwiseIcon, label: t('history'), onSelect: () => setHistory(row) }] : []),
            ...(row.mayDelete ? [{ key: 'delete', icon: TrashIcon, label: t('delete'), danger: true, onSelect: () => setDeleting(row) }] : []),
        ]
    }
    const actions = (row: ClientExpenseRow) => {
        const items = menu(row)
        if (!row.mayApprove && !items.length) return null
        return <div className="ui-row-actions">
            {row.mayApprove && <Button size="sm" onClick={() => setDecision({ row, command: 'approve' })}>{t('client_fee_approve')}<span className="ui-visually-hidden"> {row.purpose}</span></Button>}
            {items.length > 0 && <RowMenu label={t('ui_more_actions_for').replace('{name}', row.purpose)} tooltip={t('ui_more_actions')} items={items} />}
        </div>
    }
    const columns: Column<ClientExpenseRow>[] = [
        { key: 'date', header: t('expenses_date'), cell: row => <span className="ui-nowrap">{dayLabel(row.spentOn, locale)}</span> },
        { key: 'purpose', header: t('expenses_purpose'), cell: row => <>
            <ItemTitle title={<bdi>{row.purpose}</bdi>} />
            {underPurpose(row)}
        </> },
        { key: 'total', header: t('client_expense_charged'), cell: row => <>
            {charged(row)}
            {row.fromSchedule ? <div className="ui-item-detail">{t('client_expense_fee_only')}</div> : <>
                <div className="ui-item-detail ui-nowrap">{t('client_expense_part_expense').replace('{amount}', plain(row.amount))}</div>
                <div className="ui-item-detail ui-nowrap">{t('client_expense_part_fee').replace('{amount}', plain(row.fee))}</div>
            </>}
        </> },
        { key: 'state', header: t('status'), cell: state },
        { key: 'actions', header: t('audit_actions'), hideHeader: true, align: 'end', cell: actions },
    ]

    return <Page>
        <CostsHeader action={(list?.records && list.clients.length > 0) || (fees && fees.clients.length > 0) ? <>
            {fees && fees.clients.length > 0 && <AddFeeButton onClick={() => setFeeForm('add')} />}
            {list?.records && list.clients.length > 0 && <Button variant="primary" icon={PlusIcon} onClick={() => setForm('add')}>{t('client_expense_add')}</Button>}
        </> : null} />
        <CostsTabs current="client-expenses" tabs={tabs} waiting={waiting} />
        {expenseId && <Link href="/dashboard/costs?tab=client-expenses">{t('client_expenses_title')}</Link>}
        {list && !feesOnly && <TotalTiles items={[
            { label: t('client_expense_pending'), value: money(Number(list.totals.pending.amount)), note: countOf(t, locale, list.totals.pending.count, 'expenses') },
            { label: t('client_expenses_total_posted'), value: money(Number(list.totals.posted.amount)), note: countOf(t, locale, list.totals.posted.count, 'expenses') },
            { label: t('client_expenses_total_issued_year'), value: money(Number(list.totals.issuedThisYear.amount)), note: countOf(t, locale, list.totals.issuedThisYear.count, 'expenses') },
        ]} />}
        {!expenseId && (!superAdmin || !!companyId) && <FilterBar
            search={!feesOnly && <Field label={t('client_expenses_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('client_expenses_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
            activeCount={feesOnly ? 1 : filtersOn}
            onReset={feesOnly || filtered || query ? reset : undefined}
        >
            {(fees?.approves || feesOnly) && <Field key="fees" label={t('client_fees_filter')} hideLabel>{p => (
                <Select {...p} icon={ReceiptIcon} value={feesPicked} onChange={e => setFeesPicked(e.target.value as 'pending' | '')} options={[
                    { value: '', label: t('client_fees_filter_all') },
                    { value: 'pending', label: t('client_fees_filter_pending') },
                ]} />
            )}</Field>}
            {!feesOnly && <><Field label={t('expenses_filter_status')} hideLabel>{p => (
                <Select {...p} icon={CircleDashedIcon} value={status} onChange={e => { setStatus(e.target.value as ClientExpenseStatus | 'all'); setPage(1) }} options={[
                    { value: 'all', label: t('expenses_status_all') },
                    ...CLIENT_EXPENSE_STATUSES.map(s => ({ value: s, label: t(STATUS_WORDS[s]) })),
                ]} />
            )}</Field>
            <PeriodSelect about={t('approved_when')} value={approved} onChange={period => { setApproved(period); setPage(1) }} /></>}
        </FilterBar>}
        {fees && !expenseId && <ClientFeesSection fees={waitingFees ?? fees} onEdit={row => setFeeForm(row)} onChanged={refresh} />}
        {feesOnly && !waitingFees?.rows.length && (feesFailed
            ? <EmptyState icon={ReceiptIcon} title={t('doc_load_failed')} action={<Button onClick={refresh}>{t('try_again')}</Button>} />
            : !waitingFees
                ? <p role="status">{t('loading')}</p>
                : <EmptyState icon={ReceiptIcon} title={t('client_fees_none_pending')} action={<Button variant="quiet" onClick={reset}>{t('ui_reset_filters')}</Button>} />)}
        {!feesOnly && <div>
            {superAdmin && !companyId
                ? <EmptyState icon={ReceiptIcon} title={t('client_expense_choose_company')} />
                : error
                    ? <EmptyState icon={ReceiptIcon} title={t('doc_load_failed')} action={<Button onClick={refresh}>{t('try_again')}</Button>} />
                    : isLoading || !list
                        ? <p role="status">{t('loading')}</p>
                        : list.rows.length
                            ? <DataList caption={t('client_expenses_title')} rows={list.rows} rowKey={row => row.id} columns={columns}
                                tone={row => row.id === expenseId ? 'selected' : undefined}
                                card={row => <ListCard title={<bdi>{row.purpose}</bdi>} status={state(row)} note={<>
                                    <div>{underPurpose(row)}</div>
                                    <div className="ui-list-card-top">
                                        <div>
                                            {charged(row)}
                                            <div className="ui-item-detail">{row.fromSchedule ? t('client_expense_fee_only')
                                                : t('client_expense_parts').replace('{expense}', plain(row.amount)).replace('{fee}', plain(row.fee))}</div>
                                        </div>
                                        <span className="ui-hint ui-nowrap">{dayLabel(row.spentOn, locale)}</span>
                                    </div>
                                </>} foot={actions(row)} />} />
                            : filtered
                                ? <EmptyState icon={ReceiptIcon} title={t('client_expenses_none_found')} action={<Button variant="quiet" onClick={reset}>{t('ui_reset_filters')}</Button>} />
                                : <EmptyState icon={ReceiptIcon} title={t('client_expenses_empty')} />}
            {!!list && list.pages > 1 && <Pager page={page} pageCount={list.pages} onPage={setPage} />}
        </div>}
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
        <ConfirmDialog
            open={!!deleting}
            title={t('client_expense_delete_question')}
            body={deleting && t('client_expense_delete_hint')
                .replace('{purpose}', deleting.purpose).replace('{client}', clientName(deleting.client, locale))
                .replace('{amount}', money(Number(deleting.amount) + Number(deleting.fee)))}
            confirmLabel={t('delete')}
            danger
            onConfirm={() => deleting && remove(deleting)}
            onCancel={() => setDeleting(null)}
        />
        {history && <CorrectionHistory row={history} onClose={() => setHistory(null)} />}
        {decision && list && <DecideClientExpense key={decision.row.id} {...decision} rule={list.rule} onClose={() => setDecision(null)} onSaved={refresh} />}
        {fileWindow}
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
                const sent = await smallerFile(receipt)
                const tooLarge = sendProblem(receipt, sent, t, locale)
                if (tooLarge) {
                    showToast(tooLarge, 'error')
                    return
                }
                const form = new FormData()
                form.append('file', sent)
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
                hint={receipt ? shownFileName(receipt.name) : (needsReceipt ? t('client_expense_correction_receipt') : t('expenses_receipt_pick_hint'))}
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
