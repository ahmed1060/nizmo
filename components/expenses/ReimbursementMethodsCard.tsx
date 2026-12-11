'use client'

import { useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Card } from '@/components/ui'
import { apiErrorText } from '@/lib/api-error-text'
import type { PayBackWay } from '@/lib/expenses'
import { automaticReimbursementMethod, manualReimbursementMethods, REIMBURSEMENT_METHODS } from '@/lib/reimbursement-methods'
import { useReportUnsaved } from '@/lib/useUnsavedChanges'

export default function ReimbursementMethodsCard({ companyId, configured, custody, payslip, readOnly, onSaved }: {
    companyId: string
    configured: readonly PayBackWay[]
    custody: boolean
    payslip: boolean
    readOnly: boolean
    onSaved: (patch: { reimbursementMethods: PayBackWay[] }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [edited, setEdited] = useState<PayBackWay[] | null>(null)
    const [saving, setSaving] = useState(false)
    const before = configured.length ? configured : manualReimbursementMethods([], { custody, payslip })
    const methods = edited ?? before
    const dirty = [...methods].sort().join() !== [...before].sort().join()
    const automatic = automaticReimbursementMethod(edited ?? configured)
    useReportUnsaved('reimbursement-methods', dirty)

    async function save() {
        if (!dirty || !methods.length || saving || readOnly) return
        const patch = { reimbursementMethods: [...methods] }
        setSaving(true)
        try {
            const response = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', ...patch }),
            })
            if (!response.ok) {
                showToast(apiErrorText(await response.text(), t('error_generic')), 'error')
                return
            }
            onSaved(patch)
            setEdited(null)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('settings_reimbursement_title')}>
            <form onSubmit={event => { event.preventDefault(); void save() }}>
                <fieldset className="ui-field">
                    <legend className="ui-label">{t('settings_reimbursement_choose')}</legend>
                    {REIMBURSEMENT_METHODS.map(method => {
                        const checked = methods.includes(method)
                        const available = method === 'CASH' || (method === 'CUSTODY' ? custody : payslip)
                        return <label key={method}>
                            <input type="checkbox" checked={checked} disabled={saving || readOnly || (!available && !checked)}
                                onChange={event => setEdited(event.target.checked ? [...methods, method] : methods.filter(selected => selected !== method))} />
                            {' '}{t(`expenses_pay_way_${method}`)}
                        </label>
                    })}
                    <p className="ui-hint">{automatic
                        ? t('settings_reimbursement_auto').replace('{method}', t(`expenses_pay_way_${automatic}`))
                        : t('settings_reimbursement_manual')}</p>
                </fieldset>
                {!readOnly && <div className="ui-card-actions">
                    <Button type="submit" variant="primary" busy={saving} disabled={!dirty || methods.length === 0}>{t('save')}</Button>
                </div>}
            </form>
        </Card>
    )
}
