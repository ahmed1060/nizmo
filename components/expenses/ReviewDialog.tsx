'use client'

import { useState } from 'react'
import { CheckIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Details, Dialog, Field, Icon, StatusBadge, TextArea } from '@/components/ui'
import { EXPENSE_REASON_MAX, STATUS_KEYS, reasonOf, statusTone, type ExpenseRow } from '@/lib/expenses'
import { dayLabel } from '@/lib/cash-advances'
import { useBusyAction } from '@/lib/useBusyAction'
import { fileHref } from '@/lib/stored-files'
import { REFUSAL_KEYS, moneyIn, refusalWords } from './shared'

/** Whether a receipt's address is a photo, shown as it is; a PDF is shown by its link. */
const isPhoto = (url: string) => /\.(jpe?g|png|gif|webp|heic)$/i.test(new URL(url, 'https://x').pathname)

/**
 * Review (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5, Expenses): where it's
 * up to, its receipt on the start side as large as it fits, and beside it the
 * amount, the day, what it was for, whose it is and who added it. Whoever may
 * approve expenses may approve their own, and a line says so. Reject asks why,
 * needed, up to 300 characters. Decided, changed or deleted meanwhile, it
 * says so above the buttons, and the list is drawn again. For one decided, it
 * only shows, with Close.
 */
export default function ReviewDialog({ expense, viewerId, onClose, onDecided }: {
    expense: ExpenseRow | null
    viewerId: string
    onClose: () => void
    onDecided: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const money = moneyIn(locale, t('egp'))
    const action = useBusyAction()
    const busy = action.running
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState('')
    const [note, setNote] = useState<string | null>(null)
    const [shown, setShown] = useState<string | null>(null)

    // A new one opened starts afresh.
    if (expense && shown !== expense.id) {
        setShown(expense.id)
        setRejecting(false)
        setReason('')
        setNote(null)
    }

    const close = () => { if (!busy) onClose() }
    const deciding = !!expense?.mayDecide
    const own = expense?.userId === viewerId
    const reasonOk = !!reasonOf(reason)
    const first = (name: string) => name.split(' ')[0] || name

    const decide = async (decision: 'APPROVE' | 'REJECT') => {
        if (!expense) return
        setNote(null)
        const res = await fetch(`/api/expenses/${encodeURIComponent(expense.id)}/decision`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision, reason: decision === 'REJECT' ? reason : undefined, seenAt: expense.updatedAt }),
        }).catch(() => null)
        if (!res) { showToast(t('error_generic'), 'error'); return }
        if (!res.ok) {
            const { code, text } = await refusalWords(res, t)
            if (code && REFUSAL_KEYS[code]) { setNote(text); onDecided(); return }
            showToast(text, 'error')
            return
        }
        const name = first(expense.personName)
        showToast(t(decision === 'APPROVE' ? 'expenses_approved_toast' : 'expenses_rejected_toast').replace('{name}', name), 'success')
        onDecided()
        onClose()
    }

    const step = (label: string, state: 'done' | 'failed' | 'todo') => (
        <li className="ui-steps-item" data-state={state}>
            <span className="ui-steps-mark" aria-hidden="true">{state === 'done' && <Icon icon={CheckIcon} size={14} />}{state === 'failed' && <Icon icon={XIcon} size={14} />}</span>
            {label}
        </li>
    )

    return (
        <Dialog
            open={!!expense}
            onClose={close}
            className="ui-expense-dialog"
            title={t('expenses_review_title').replace('{name}', expense?.personName ?? '')}
            actions={<>
                {note && <p className="ui-dialog-note" role="alert">{note}</p>}
                <Button onClick={close} disabled={busy}>{t('close')}</Button>
                {deciding && !rejecting && <Button disabled={busy} onClick={() => setRejecting(true)}>{t('expenses_reject')}</Button>}
                {deciding && !rejecting && <Button variant="primary" busy={busy} onClick={() => { void action.run('approve', () => decide('APPROVE')) }}>{t('expenses_approve')}</Button>}
                {deciding && rejecting && (
                    <Button variant="danger" busy={busy} aria-disabled={!reasonOk || undefined}
                        onClick={() => { if (reasonOk) void action.run('reject', () => decide('REJECT')) }}>
                        {t('expenses_reject_confirm')}
                    </Button>
                )}
            </>}
        >
            {expense && (
                <div className="ui-dialog-body">
                    <div className="ui-expense-steps">
                        <ol className="ui-steps" aria-label={t('expenses_steps_label')}>
                            {step(t('expenses_step_sent'), 'done')}
                            {expense.status === 'REJECTED'
                                ? step(t('expenses_step_rejected'), 'failed')
                                : step(t('expenses_step_approved'), expense.status === 'WAITING' ? 'todo' : 'done')}
                            {expense.status !== 'REJECTED' && step(t('expenses_step_paid'), expense.status === 'PAID' ? 'done' : 'todo')}
                        </ol>
                        <StatusBadge tone={statusTone(expense.status)}>{t(STATUS_KEYS[expense.status])}</StatusBadge>
                    </div>
                    <div className="ui-expense-review">
                        <figure className="ui-expense-receipt">
                            {expense.receiptUrl
                                ? <>
                                    {isPhoto(expense.receiptUrl)
                                        // A receipt from the company's own storage, of any size: shown as it is, not resized by Next.
                                        // eslint-disable-next-line @next/next/no-img-element
                                        ? <img src={fileHref(expense.receiptUrl)} alt={t('expenses_receipt')} width={640} height={480} />
                                        : <span className="ui-expense-receipt-file">{t('expenses_receipt')}</span>}
                                    <figcaption>
                                        <a href={fileHref(expense.receiptUrl)} target="_blank" rel="noopener noreferrer">
                                            {t('expenses_open_full')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span>
                                        </a>
                                    </figcaption>
                                </>
                                : <span className="ui-expense-receipt-none">{t('expenses_no_receipt_attached')}</span>}
                        </figure>
                        <div className="ui-expense-facts">
                            <p className="ui-expense-amount ui-num">{money(expense.amount)}</p>
                            <Details items={[
                                { label: t('expenses_date'), value: dayLabel(expense.spentOn, locale) },
                                { label: t('expenses_purpose'), value: <bdi>{expense.purpose}</bdi> },
                                ...(expense.details ? [{ label: t('expenses_details_label'), value: <bdi>{expense.details}</bdi> }] : []),
                                { label: t('expenses_who_for'), value: <bdi>{expense.personName}</bdi> },
                                { label: t('expenses_who_added'), value: <bdi>{expense.addedByName ?? expense.personName}</bdi> },
                                ...(expense.rejectionReason ? [{ label: t('expenses_reject_reason'), value: <bdi className="ui-error">{expense.rejectionReason}</bdi> }] : []),
                            ]} />
                            {deciding && own && <p className="ui-hint">{t('expenses_own_note')}</p>}
                        </div>
                    </div>
                    {deciding && rejecting && (
                        <Field label={t('expenses_reject_reason')} hint={t('expenses_reject_reason_hint').replace('{name}', first(expense.personName))}>{p => (
                            <TextArea {...p} name="reason" autoComplete="off" rows={3} maxLength={EXPENSE_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} autoFocus />
                        )}</Field>
                    )}
                </div>
            )}
        </Dialog>
    )
}
