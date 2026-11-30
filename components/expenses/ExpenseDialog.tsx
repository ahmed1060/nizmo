'use client'

import { useId, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog, Field, FileChip, FileChips, FilePicker, Select, TextArea, TextInput } from '@/components/ui'
import {
    EXPENSE_PURPOSE_MAX, EXPENSE_RECEIPT_ACCEPT, amountOf, dateAllowed, purposeOf, receiptHint, receiptNeeded, type ExpenseRow, type ReceiptRule,
} from '@/lib/expenses'
import { RECEIPTS_FOLDER } from '@/lib/task-costs'
import { useBusyAction } from '@/lib/useBusyAction'
import type { TranslationKey } from '@/lib/translations'
import { REFUSAL_KEYS, moneyIn, refusalWords } from './shared'

const AMOUNT_ERRORS: Record<string, TranslationKey> = {
    EXPENSE_AMOUNT_NOT_NUMBER: 'expenses_err_not_number',
    EXPENSE_AMOUNT_NOT_POSITIVE: 'expenses_err_not_positive',
    EXPENSE_AMOUNT_PIASTRE: 'expenses_err_piastre',
    EXPENSE_AMOUNT_TOO_LARGE: 'expenses_err_too_large',
}

/**
 * Add cost, and Change for one waiting (LATER_CHANGES_PLAN.md §7.25; DESIGN.md
 * §5.5, Expenses): who it's for, for whoever holds Pay expenses (the Super
 * Admin's for someone only); the amount,
 * the day it was spent and what it was for, each checked as it's typed, by
 * the rules the server checks again (lib/expenses.ts); and its receipt, which
 * the company may ask for from an amount. Send for approval stays focusable
 * while it waits, with aria-disabled, until all of it is right.
 */
export default function ExpenseDialog({ open, editing, rule, today, people, viewer, forSomeoneOnly = false, onClose, onSaved }: {
    open: boolean
    /** The one being changed; none to add one. */
    editing: ExpenseRow | null
    rule: ReceiptRule
    today: string
    /** Whom one may be added for; none for whoever adds only their own. */
    people: { id: string; name: string }[]
    viewer: { id: string; name: string }
    /** For someone of the company only, never oneself: the Super Admin's, who is no one's person (Codex on PR 460). */
    forSomeoneOnly?: boolean
    onClose: () => void
    onSaved: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const formId = useId()
    const money = moneyIn(locale, t('egp'))
    const action = useBusyAction()
    const saving = action.running
    // Myself or someone else, and whom: only where one may be added for someone else.
    const forOthers = !editing && people.some(p => p.id !== viewer.id)
    const [forWhom, setForWhom] = useState<'me' | 'other'>(forSomeoneOnly ? 'other' : 'me')
    const [personId, setPersonId] = useState('')
    const [amount, setAmount] = useState(editing ? editing.amount : '')
    const [date, setDate] = useState(editing ? editing.spentOn : today)
    const [purpose, setPurpose] = useState(editing?.purpose ?? '')
    const [file, setFile] = useState<File | null>(null)
    // The receipt it has, while changing one, until it's removed or replaced.
    const [kept, setKept] = useState<string | null>(editing?.receiptUrl ?? null)
    const [uploaded, setUploaded] = useState<{ file: File; url: string } | null>(null)
    const [touched, setTouched] = useState({ amount: false, purpose: false })
    const [serverError, setServerError] = useState<string | null>(null)

    const parsed = amountOf(amount)
    const amountError = touched.amount && 'error' in parsed ? t(AMOUNT_ERRORS[parsed.error]) : undefined
    const dateError = date && !dateAllowed(date, today) ? t('expenses_err_date') : undefined
    const purposeOk = !!purposeOf(purpose)
    const purposeError = touched.purpose && !purposeOk ? t('expenses_err_purpose') : undefined
    const value = 'amount' in parsed ? parsed.amount : null
    const attached = !!file || !!kept
    const hint = receiptHint(rule, value, attached)
    const hintText = t(hint.key).replace('{amount}', money(rule.receiptFrom))
    const needsReceipt = value !== null && receiptNeeded(rule, value) && !attached
    const personPicked = !forOthers || forWhom === 'me' || !!personId
    const ready = value !== null && !!date && !dateError && purposeOk && !needsReceipt && personPicked

    const receiptUrl = async (): Promise<string | null> => {
        if (!file) return kept
        if (uploaded?.file === file) return uploaded.url
        const form = new FormData()
        form.append('file', file)
        form.append('folder', RECEIPTS_FOLDER)
        const res = await fetch('/api/upload', { method: 'POST', body: form }).catch(() => null)
        const result = res?.ok ? await res.json().catch(() => null) : null
        if (!result?.success || typeof result.data?.url !== 'string') throw new Error(t('expenses_receipt_upload_failed'))
        setUploaded({ file, url: result.data.url })
        return result.data.url as string
    }

    const send = async () => {
        setServerError(null)
        try {
            const body = {
                amount, spentOn: date, purpose, receiptUrl: await receiptUrl(),
                ...(forOthers && forWhom === 'other' ? { forUserId: personId } : {}),
                // Changed as Change showed it: one changed meanwhile, in another window, is refused (Codex on PR 460).
                ...(editing ? { seenAt: editing.updatedAt } : {}),
            }
            const init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
            const res = editing
                ? await fetch(`/api/expenses/${encodeURIComponent(editing.id)}`, { method: 'PATCH', ...init })
                : await fetch('/api/expenses', { method: 'POST', ...init })
            if (!res.ok) {
                const { code, text } = await refusalWords(res, t)
                // Decided or withdrawn meanwhile: said above the buttons, and the list is drawn again.
                if (code && REFUSAL_KEYS[code]) { setServerError(code === 'EXPENSE_CHANGED' ? t('expenses_err_changed_elsewhere') : text); onSaved(); return }
                showToast(text, 'error')
                return
            }
            const named = forOthers && forWhom === 'other' ? people.find(p => p.id === personId)?.name : null
            showToast(editing ? t('expenses_changed_toast') : named ? t('expenses_sent_for_toast').replace('{name}', named) : t('expenses_sent_toast'), 'success')
            onSaved()
            onClose()
        } catch (error) {
            showToast(error instanceof Error && error.message ? error.message : t('error_generic'), 'error')
        }
    }

    const submit = (e?: { preventDefault: () => void }) => {
        e?.preventDefault()
        setTouched({ amount: true, purpose: true })
        if (!ready || saving) return
        void action.run('save', send)
    }

    return (
        <Dialog
            open={open}
            onClose={() => { if (!saving) onClose() }}
            title={t(editing ? 'expenses_change_title' : 'expenses_add')}
            actions={<>
                {serverError && <p className="ui-dialog-note" role="alert">{serverError}</p>}
                <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
                {/* Focusable while it waits, so it can be found and its reason read (DESIGN.md §5.5). */}
                <Button type="submit" form={formId} variant="primary" busy={saving} aria-disabled={!ready || undefined}>
                    {t(editing ? 'expenses_save_change' : 'expenses_send')}
                </Button>
            </>}
        >
            <form id={formId} onSubmit={submit} className="ui-dialog-body" noValidate>
                {!editing && <p className="ui-hint">{t('expenses_add_hint')}</p>}
                {forOthers && !forSomeoneOnly && (
                    <Choice
                        legend={t('expenses_for')}
                        name="for"
                        value={forWhom}
                        onChange={value => { setForWhom(value); if (value === 'me') setPersonId('') }}
                        options={[
                            { value: 'me', label: <span>{t('expenses_for_me')}<span className="ui-hint ui-choice-line"><bdi>{viewer.name}</bdi></span></span> },
                            { value: 'other', label: <span>{t('expenses_for_other')}<span className="ui-hint ui-choice-line">{t('expenses_for_other_hint')}</span></span> },
                        ]}
                    />
                )}
                {forOthers && forWhom === 'other' && (
                    <Field label={t('expenses_person')} hint={t('expenses_person_hint')}>{p => (
                        <Select {...p} name="person" value={personId} onChange={e => setPersonId(e.target.value)} options={[
                            { value: '', label: t('expenses_person_choose') },
                            ...people.filter(x => x.id !== viewer.id).map(x => ({ value: x.id, label: x.name })),
                        ]} />
                    )}</Field>
                )}
                <Field label={t('expenses_amount')} hint={t('expenses_amount_hint')} error={amountError}>{p => (
                    <TextInput {...p} name="amount" autoComplete="off" inputMode="decimal" value={amount}
                        onChange={e => setAmount(e.target.value)} onBlur={() => setTouched(x => ({ ...x, amount: true }))} />
                )}</Field>
                <DatePickerSingle name="date" label={t('expenses_date')} hint={t('expenses_date_hint')} value={date} maxDate={today} error={dateError} onChange={setDate} />
                <Field label={t('expenses_purpose')} error={purposeError}>{p => (
                    <TextArea {...p} name="purpose" autoComplete="off" rows={2} maxLength={EXPENSE_PURPOSE_MAX} placeholder={t('expenses_purpose_placeholder')} value={purpose}
                        onChange={e => setPurpose(e.target.value)} onBlur={() => setTouched(x => ({ ...x, purpose: true }))} />
                )}</Field>
                <div className="ui-field">
                    <span className="ui-label">{t('expenses_receipt')}</span>
                    {(file || kept) && (
                        <FileChips label={t('expenses_receipt')}>
                            {file
                                ? <FileChip name={file.name} size={file.size} onRemove={saving ? undefined : () => setFile(null)} />
                                : <FileChip name={t('expenses_receipt')} href={kept!} onRemove={saving ? undefined : () => setKept(null)} />}
                        </FileChips>
                    )}
                    {!file && !kept && (
                        <FilePicker label={t('expenses_receipt_attach')} hint={t('expenses_receipt_pick_hint')} accept={EXPENSE_RECEIPT_ACCEPT}
                            onFiles={files => setFile(files[0] ?? null)} disabled={saving} multiple={false} />
                    )}
                    <p className={hint.tone === 'waiting' ? 'ui-hint ui-hint-waiting' : 'ui-hint'} aria-live="polite">{hintText}</p>
                </div>
            </form>
        </Dialog>
    )
}
