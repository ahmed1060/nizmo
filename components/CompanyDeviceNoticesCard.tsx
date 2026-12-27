'use client'

import { Button, Card, Row, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useBusyAction } from '@/lib/useBusyAction'

/**
 * Whether the company's people, and its clients', may have notifications on
 * their own phones and computers (LATER_CHANGES_PLAN.md §7.76). Off to begin
 * with. On, each of them still turns it on for each device; off again, every
 * device stops at once and keeps its place for when it's back.
 */
export default function CompanyDeviceNoticesCard({ companyId, on, onSaved, readOnly = false }: {
    companyId: string
    on: boolean
    onSaved: (next: { deviceNoticesOn: boolean }) => void
    /** Shown, not changed: someone who holds settings.view without settings.edit. */
    readOnly?: boolean
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const saving = useBusyAction()

    const save = (next: boolean) => saving.run('device-notices', async () => {
        const res = await fetch('/api/company-settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ companyId, tab: 'general', deviceNoticesOn: next }),
        }).catch(() => null)
        if (!res?.ok) {
            const data = await res?.json().catch(() => null)
            return showToast(data?.error || t('error_generic'), 'error')
        }
        onSaved({ deviceNoticesOn: next })
        showToast(t('settings_saved_success'), 'success')
    })

    return (
        <Card title={t('settings_device_notices')}>
            <ul className="ui-rows ui-rows-flush" aria-label={t('settings_device_notices')}>
                <Row
                    title={t('settings_device_notices_label')}
                    detail={t('settings_device_notices_hint')}
                    end={<>
                        <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'advances_on' : 'advances_off_badge')}</StatusBadge>
                        {!readOnly && (
                            <Button size="sm" variant={on ? 'secondary' : 'primary'} busy={saving.running} onClick={() => { void save(!on) }}>
                                {t(on ? 'settings_turn_off' : 'settings_turn_on')}
                            </Button>
                        )}
                    </>}
                />
            </ul>
        </Card>
    )
}
