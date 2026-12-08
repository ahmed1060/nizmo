'use client'

import { useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { useReportUnsaved } from '@/lib/useUnsavedChanges'
import { Button, Card } from '@/components/ui'

export default function ClientExpenseCorrectionsCard({ companyId, enabled, readOnly, onSaved }: {
    companyId: string; enabled: boolean; readOnly: boolean; onSaved: (next: { clientExpenseCorrections: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [picked, setPicked] = useState<boolean | null>(null)
    const [saving, setSaving] = useState(false)
    const value = picked ?? enabled
    const dirty = value !== enabled
    useReportUnsaved('client-expense-corrections', dirty)

    const save = async (e: FormEvent) => {
        e.preventDefault()
        if (readOnly || !dirty || saving) return
        const next = { clientExpenseCorrections: value }
        setSaving(true)
        try {
            const result = await fetch('/api/company-settings', {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', ...next }),
            })
            if (!result.ok) {
                showToast(apiErrorText(await result.text(), t('error_generic')), 'error')
                return
            }
            onSaved(next)
            setPicked(null)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return <Card title={t('client_expenses_title')}>
        <form onSubmit={save}>
            <label className="ui-choice">
                <input type="checkbox" className="ui-check" checked={value} disabled={readOnly || saving} onChange={e => setPicked(e.target.checked)} />
                {t('client_expense_corrections_setting')}
            </label>
            <p className="ui-hint">{t('client_expense_corrections_hint')}</p>
            {!readOnly && <Button type="submit" variant="primary" busy={saving} disabled={!dirty}>{t('save')}</Button>}
        </form>
    </Card>
}
