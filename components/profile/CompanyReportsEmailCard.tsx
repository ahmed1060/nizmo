'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Button, Card, Row, Rows, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { fetcher } from '@/lib/swr-fetcher'

/**
 * Whether one's own company reports are emailed to them (LATER_CHANGES_PLAN.md
 * §7.73, PR 4), on their own profile. There only for whoever the reports go
 * to, so not at all until that's known. Off, the button on Home stays.
 */
export default function CompanyReportsEmailCard() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const { data, mutate } = useSWR<{ data: { on: boolean | null } }>('/api/company-reports/email', fetcher)
    const [saving, setSaving] = useState(false)
    const on = data?.data?.on
    if (typeof on !== 'boolean') return null

    const save = async () => {
        setSaving(true)
        try {
            const res = await fetch('/api/company-reports/email', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ on: !on }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            await mutate({ data: { on: !on } }, { revalidate: false })
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('company_reports')}>
            <p className="ui-card-note">{t('company_reports_email_note')}</p>
            <Rows label={t('company_reports')}>
                <Row title={t('company_reports_email_label')} end={<>
                    <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'task_check_ins_on_badge' : 'task_check_ins_off_badge')}</StatusBadge>
                    <Button size="sm" variant={on ? 'secondary' : 'primary'} busy={saving}
                        aria-label={`${t(on ? 'settings_turn_off' : 'settings_turn_on')} ${t('company_reports_email_label')}`}
                        onClick={() => { void save() }}>{t(on ? 'settings_turn_off' : 'settings_turn_on')}</Button>
                </>} />
            </Rows>
        </Card>
    )
}
