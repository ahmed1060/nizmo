'use client'

import { useState } from 'react'
import { Button, Card, Row, Rows, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'

export default function OptionalRatingCard({ companyId, tab, on, readOnly, onSaved }: {
    companyId: string
    tab: 'tasks' | 'obligations'
    on: boolean
    readOnly: boolean
    onSaved: (values: { taskRatingOptional?: boolean; obligationRatingOptional?: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [saving, setSaving] = useState(false)
    const title = t(tab === 'tasks' ? 'task_rating_optional' : 'obligation_rating_optional')

    const save = async () => {
        setSaving(true)
        try {
            const values = tab === 'tasks' ? { taskRatingOptional: !on } : { obligationRatingOptional: !on }
            const res = await fetch('/api/company-settings', {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab, ...values }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved(values)
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return <Card title={title}>
        <Rows label={title}>
            <Row title={t(on ? 'rating_optional_on_hint' : 'rating_optional_off_hint')} end={<>
                <StatusBadge tone={on ? 'good' : 'neutral'}>
                    {t(on ? 'task_check_ins_on_badge' : 'task_check_ins_off_badge')}
                </StatusBadge>
                {!readOnly && <Button size="sm" variant={on ? 'secondary' : 'primary'} busy={saving} onClick={() => { void save() }}>
                    {t(on ? 'settings_turn_off' : 'settings_turn_on')}
                </Button>}
            </>} />
        </Rows>
    </Card>
}
