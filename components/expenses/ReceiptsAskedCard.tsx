'use client'

import { useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { amountOf } from '@/lib/expenses'
import { useReportUnsaved } from '@/lib/useUnsavedChanges'
import { Button, Card, Choice, Field, TextInput } from '@/components/ui'

type Asked = 'no' | 'yes'

/**
 * Ask for receipts (LATER_CHANGES_PLAN.md §7.25; DESIGN.md §5.5, Expenses),
 * on Company settings' General tab: off as it starts; on, from what amount
 * in EGP, 0 for every expense. Add cost waits for the receipt from there, and
 * whoever approves one sees it beside it. A choice of two, as the tab's other
 * cards are, rather than a switch, which the building blocks have none of.
 */
export default function ReceiptsAskedCard({ companyId, asked, from, readOnly, onSaved }: {
    companyId: string
    asked: boolean
    from: number
    /** Shown, not changed: someone who may only look at the tab. */
    readOnly: boolean
    onSaved: (next: { receiptsAsked: boolean; receiptFrom: number }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [picked, setPicked] = useState<Asked | null>(null)
    const [typed, setTyped] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const value: Asked = picked ?? (asked ? 'yes' : 'no')
    const amountText = typed ?? from.toFixed(2)
    // 0 is every expense, so only a negative or a wrong number is refused.
    const parsed = amountText.trim() === '' || Number(amountText) === 0 ? { amount: 0 } : amountOf(amountText)
    const amountError = value === 'yes' && 'error' in parsed
        ? t(parsed.error === 'EXPENSE_AMOUNT_PIASTRE' ? 'expenses_err_piastre' : parsed.error === 'EXPENSE_AMOUNT_TOO_LARGE' ? 'expenses_err_too_large' : 'expenses_err_not_number')
        : undefined
    const amount = 'amount' in parsed ? parsed.amount : null
    const dirty = (value === 'yes') !== asked || (value === 'yes' && amount !== null && amount !== from)
    useReportUnsaved('receipts-asked', dirty)

    const save = async (e: FormEvent) => {
        e.preventDefault()
        if (!dirty || saving || amountError) return
        const next = { receiptsAsked: value === 'yes', receiptFrom: value === 'yes' ? amount ?? 0 : from }
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', ...next }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved(next)
            setPicked(null)
            setTyped(null)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('settings_receipts_title')}>
            <form onSubmit={save} noValidate>
                <Choice<Asked>
                    legend={t('settings_receipts_question')}
                    name={`${companyId}-receipts-asked`}
                    value={value}
                    onChange={setPicked}
                    hint={t('settings_receipts_hint')}
                    options={[
                        { value: 'no', label: t('settings_receipts_no'), disabled: readOnly },
                        { value: 'yes', label: t('settings_receipts_yes'), disabled: readOnly },
                    ]}
                />
                {value === 'yes' && (
                    <Field label={t('settings_receipt_from')} hint={t('settings_receipt_from_hint')} error={amountError}>{p => (
                        <TextInput {...p} name="receiptFrom" autoComplete="off" inputMode="decimal" readOnly={readOnly} value={amountText} onChange={e => setTyped(e.target.value)} />
                    )}</Field>
                )}
                {!readOnly && (
                    <div className="ui-card-actions">
                        <Button type="submit" variant="primary" busy={saving} disabled={!dirty || !!amountError}>{t('save')}</Button>
                    </div>
                )}
            </form>
        </Card>
    )
}
