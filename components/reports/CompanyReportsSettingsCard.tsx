'use client'

import { useState } from 'react'
import { Button, Card, Row, Rows, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'

/**
 * Company reports, the General tab's switch (LATER_CHANGES_PLAN.md §7.73, PR
 * 3): off to start, and while it's off nobody in the company has the button.
 */
export default function CompanyReportsSettingsCard({ companyId, on, readOnly, onSaved }: {
    companyId: string
    on: boolean
    readOnly: boolean
    onSaved: (updated: { companyReportsOn: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [saving, setSaving] = useState(false)

    const save = async () => {
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', companyReportsOn: !on }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved({ companyReportsOn: !on })
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('company_reports')}>
            <p className="ui-card-note">{t('company_reports_note')}</p>
            <Rows label={t('company_reports')}>
                <Row title={t('company_reports_label')} end={<>
                    <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'task_check_ins_on_badge' : 'task_check_ins_off_badge')}</StatusBadge>
                    {!readOnly && <Button size="sm" variant={on ? 'secondary' : 'primary'} busy={saving}
                        aria-label={`${t(on ? 'settings_turn_off' : 'settings_turn_on')} ${t('company_reports')}`}
                        onClick={() => { void save() }}>{t(on ? 'settings_turn_off' : 'settings_turn_on')}</Button>}
                </>} />
            </Rows>
        </Card>
    )
}
