'use client'

import { useId, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog, Field, FileChip, FileChips, FilePicker, NamePicker, Select, TextArea, TextInput, type PickedName } from '@/components/ui'
import { useListNames } from '@/components/lists/useListNames'
import {
    EXPENSE_DETAILS_MAX, EXPENSE_PURPOSE_MAX, EXPENSE_RECEIPT_ACCEPT, amountOf, dateAllowed, detailsOf, expenseBody, nameToSend, purposeOf, receiptHint, receiptNeeded, type ExpenseRow, type ReceiptRule,
} from '@/lib/expenses'
import { RECEIPTS_FOLDER } from '@/lib/task-costs'
import { clientName } from "@/lib/client-list"
import { useBusyAction } from '@/lib/useBusyAction'
import type { TranslationKey } from '@/lib/translations'
import { REFUSAL_KEYS, moneyIn, refusalWords } from './shared'
import { fileToSend } from '@/lib/smaller-file'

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
export default function ExpenseDialog({ open, editing, rule, today, people, viewer, forSomeoneOnly = false, namesFromList = false, companyId = null, clientExpense, onClose, onSaved }: {
    open: boolean
    /** The one being changed; none to add one. */
    editing: Pick<ExpenseRow, "id" | "amount" | "spentOn" | "purpose" | "nameEntryId" | "details" | "receiptUrl" | "updatedAt"> | null
    clientExpense?: { clients: { id: string; name: string; nameAr?: string | null }[]; fee?: string; clientId?: string }
    rule: ReceiptRule
    today: string
    /** Whom one may be added for; none for whoever adds only their own. */
    people: { id: string; name: string }[]
    viewer: { id: string; name: string }
    /** For someone of the company only, never oneself: the Super Admin's, who is no one's person (Codex on PR 460). */
    forSomeoneOnly?: boolean
    /** The company keeps cost names to its saved list (the owner's choice on PR 460). */
    namesFromList?: boolean
    /** The company whose saved names are offered: the Super Admin's pick. */
    companyId?: string | null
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
    const [clientId, setClientId] = useState(clientExpense?.clientId ?? '')
    const [fee, setFee] = useState(clientExpense?.fee ?? '')
    const feeValid = !clientExpense || 'amount' in amountOf(fee, { allowZero: true })
    const [amount, setAmount] = useState(editing ? editing.amount : '')
    const [date, setDate] = useState(editing ? editing.spentOn : today)
    // Its cost name, from the company's saved Cost names as a task cost's is, and its details (PR 460).
    const costNames = useListNames('COST_NAME', companyId)
    const [name, setName] = useState<PickedName>({ text: editing?.purpose ?? '', entryId: editing?.nameEntryId ?? null })
    const [nameProblem, setNameProblem] = useState<{ key: 'cost_name_needed' | 'cost_name_not_listed_add' | 'cost_name_not_listed_ask'; typed: string } | null>(null)
    const [details, setDetails] = useState(editing?.details ?? '')
    const [file, setFile] = useState<File | null>(null)
    // The receipt it has, while changing one, until it's removed or replaced.
    const [kept, setKept] = useState<string | null>(editing?.receiptUrl ?? null)
    const [uploaded, setUploaded] = useState<{ file: File; url: string } | null>(null)
    const [touched, setTouched] = useState({ amount: false, purpose: false })
    const [serverError, setServerError] = useState<string | null>(null)

    const parsed = amountOf(amount)
    const amountError = touched.amount && 'error' in parsed ? t(AMOUNT_ERRORS[parsed.error]) : undefined
    const dateError = date && !dateAllowed(date, today) ? t('expenses_err_date') : undefined
    const purposeOk = !!purposeOf(name.text)
    const purposeError = nameProblem
        ? <span role="alert">{t(nameProblem.key).replace('{name}', nameProblem.typed)}</span>
        : touched.purpose && !purposeOk ? t('expenses_err_purpose') : undefined
    const detailsOk = detailsOf(details) !== undefined
    const value = 'amount' in parsed ? parsed.amount : null
    const attached = !!file || !!kept
    const hint = receiptHint(rule, value, attached)
    const hintText = t(hint.key).replace('{amount}', money(rule.receiptFrom))
    const needsReceipt = value !== null && receiptNeeded(rule, value) && !attached
    const personPicked = !forOthers || forWhom === 'me' || !!personId
    const ready = value !== null && !!date && !dateError && purposeOk && detailsOk && !needsReceipt && personPicked && feeValid && (!clientExpense || !!clientId)

    const receiptUrl = async (): Promise<string | null> => {
        if (!file) return kept
        if (uploaded?.file === file) return uploaded.url
        const form = new FormData()
        form.append('file', await fileToSend(file, t, locale))
        form.append('folder', RECEIPTS_FOLDER)
        const res = await fetch('/api/upload', { method: 'POST', body: form }).catch(() => null)
        const result = res?.ok ? await res.json().catch(() => null) : null
        if (!result?.success || typeof result.data?.url !== 'string') throw new Error(t('expenses_receipt_upload_failed'))
        setUploaded({ file, url: result.data.url })
        return result.data.url as string
    }

    const send = async () => {
        setServerError(null)
        // Where the company keeps cost names to its list, one of it, picked or
        // typed as it; else it says why under the field. If the list doesn't
        // answer, it's sent as it is, and the server checks it.
        const checked = await nameToSend(name, namesFromList, costNames.suggest)
        if ('problem' in checked) {
            setNameProblem({ key: checked.problem === 'needed' ? 'cost_name_needed' : costNames.onAdd ? 'cost_name_not_listed_add' : 'cost_name_not_listed_ask', typed: checked.typed })
            return
        }
        if (checked.name !== name) setName(checked.name)
        try {
            const body = expenseBody({
                amount, spentOn: date, name: checked.name, details, receiptUrl: await receiptUrl(),
                forUserId: forOthers && forWhom === 'other' ? personId : null,
                // Changed as Change showed it: one changed meanwhile, in another window, is refused (Codex on PR 460).
                seenAt: editing ? editing.updatedAt : null,
            })
            const payload = clientExpense ? { ...body, clientId, fee, command: 'edit' } : body
            const init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
            const res = clientExpense
                ? editing
                    ? await fetch(`/api/client-expenses/${encodeURIComponent(editing.id)}`, { method: 'PATCH', ...init })
                    : await fetch('/api/client-expenses', { method: 'POST', ...init })
                : editing
                    ? await fetch(`/api/expenses/${encodeURIComponent(editing.id)}`, { method: 'PATCH', ...init })
                    : await fetch('/api/expenses', { method: 'POST', ...init })
            if (!res.ok) {
                const { code, text } = await refusalWords(res, t)
                // Decided or deleted meanwhile: said above the buttons, and the list is drawn again.
                if (code && REFUSAL_KEYS[code]) { setServerError(code === 'EXPENSE_CHANGED' ? t('expenses_err_changed_elsewhere') : text); onSaved(); return }
                showToast(text, 'error')
                return
            }
            const forName = forOthers && forWhom === 'other' ? people.find(p => p.id === personId)?.name : null
            showToast(editing ? t('expenses_changed_toast') : forName ? t('expenses_sent_for_toast').replace('{name}', forName) : t('expenses_sent_toast'), 'success')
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
            title={t(editing ? 'expenses_change_title' : clientExpense ? 'client_expense_add' : 'expenses_add')}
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
                {!editing && !clientExpense && <p className="ui-hint">{t('expenses_add_hint')}</p>}
                {clientExpense && <Field label={t('statement_client')}>{p => (
                    <Select {...p} value={clientId} onChange={e => setClientId(e.target.value)} options={[
                        { value: '', label: t('client_expense_choose_client') },
                        ...clientExpense.clients.map(client => ({ value: client.id, label: clientName(client, locale) })),
                    ]} />
                )}</Field>}
                {forOthers && !forSomeoneOnly && (
                    <Choice
                        legend={t('expenses_for')}
                        name="for"
                        value={forWhom}
                        onChange={value => { setForWhom(value); if (value === 'me') setPersonId('') }}
                        options={[
                            { value: 'me', label: <span>{t('expenses_for_me')}<span className="ui-hint ui-choice-line"><bdi>{people.find(p => p.id === viewer.id)?.name ?? viewer.name}</bdi></span></span> },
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
                <Field label={t('expenses_purpose')} hint={t(namesFromList ? 'expenses_name_hint_list' : 'expenses_name_hint')} error={purposeError}>{p => (
                    <NamePicker
                        {...p}
                        placeholder={t(namesFromList ? 'cost_name_from_list_placeholder' : 'expenses_purpose_placeholder')}
                        value={name}
                        onChange={v => { setNameProblem(null); setName(v); setTouched(x => ({ ...x, purpose: true })) }}
                        {...costNames}
                        addLabel={t('lists_add_to_list')}
                        failedLabel={t('lists_add_failed')}
                        maxLength={EXPENSE_PURPOSE_MAX}
                    />
                )}</Field>
                <Field label={t('expenses_details')} error={detailsOk ? undefined : t('expenses_err_details')}>{p => (
                    <TextArea {...p} name="details" autoComplete="off" rows={2} maxLength={EXPENSE_DETAILS_MAX} placeholder={t('expenses_details_placeholder')} value={details}
                        onChange={e => setDetails(e.target.value)} />
                )}</Field>
                <Field label={t('expenses_amount')} hint={t('expenses_amount_hint')} error={amountError}>{p => (
                    <TextInput {...p} name="amount" autoComplete="off" inputMode="decimal" value={amount}
                        onChange={e => setAmount(e.target.value)} onBlur={() => setTouched(x => ({ ...x, amount: true }))} />
                )}</Field>
                {clientExpense && <Field label={t('client_expense_fee')} hint={t('client_expense_fee_hint')}
                    error={fee && !feeValid ? t('client_expense_fee_invalid') : undefined}>{p => (
                    <TextInput {...p} name="fee" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} />
                )}</Field>}
                <DatePickerSingle name="date" label={t('expenses_date')} hint={t('expenses_date_hint')} value={date} maxDate={today} error={dateError} onChange={setDate} />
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
