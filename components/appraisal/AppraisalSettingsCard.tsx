'use client'

import { useState } from 'react'
import { Button, Card, Row, Rows, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'

type AppraisalSetting = 'employeeAppraisal' | 'appraisalTopForEveryone'

export default function AppraisalSettingsCard({ companyId, enabled, shared, mayShare, readOnly, onSaved }: {
    companyId: string
    enabled: boolean
    shared: boolean
    mayShare: boolean
    readOnly: boolean
    onSaved: (updated: Partial<Record<AppraisalSetting, boolean>>) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [saving, setSaving] = useState<AppraisalSetting | null>(null)

    const save = async (field: AppraisalSetting, next: boolean) => {
        setSaving(field)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', [field]: next }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved({ [field]: next })
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(null)
        }
    }

    const action = (field: AppraisalSetting, on: boolean, label: string) => <>
        <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'task_check_ins_on_badge' : 'task_check_ins_off_badge')}</StatusBadge>
        {!readOnly && <Button size="sm" variant={on ? 'secondary' : 'primary'} busy={saving === field}
            disabled={saving !== null} aria-label={`${t(on ? 'settings_turn_off' : 'settings_turn_on')} ${label}`}
            onClick={() => { void save(field, !on) }}>{t(on ? 'settings_turn_off' : 'settings_turn_on')}</Button>}
    </>

    return <Card title={t('appraisal_setting')}>
        <Rows label={t('appraisal_setting')}>
            <Row title={t('appraisal_setting_label')} end={action('employeeAppraisal', enabled, t('appraisal_setting'))} />
            {enabled && mayShare && <Row title={t('appraisal_share')}
                end={action('appraisalTopForEveryone', shared, t('appraisal_share'))} />}
        </Rows>
    </Card>
}
