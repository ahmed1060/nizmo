'use client'

import { useId, useState } from 'react'
import { Card, Page, PageHeader } from '@/components/ui'
import { ThisDeviceCard } from '@/components/notifications/ThisDeviceCard'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useBusyAction } from '@/lib/useBusyAction'
import { apiErrorText } from '@/lib/api-error-text'

/**
 * What reaches one of a client's people outside the portal: notifications on
 * the device in hand, where the company has them (LATER_CHANGES_PLAN.md
 * §7.76), and the emails. Everything stays in the portal's bell.
 */
export function PortalNotificationPreferences({ initialOn, deviceKey = null }: {
    initialOn: boolean
    /** The server's key, or null where devices aren't offered. */
    deviceKey?: string | null
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const field = useId()
    const saving = useBusyAction()
    const [on, setOn] = useState(initialOn)

    const save = (next: boolean) => void saving.run('notification-preference', async () => {
        try {
            const response = await fetch('/api/portal/notification-preferences', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ on: next }),
            })
            if (!response.ok) {
                showToast(apiErrorText(await response.text(), t('error_generic')), 'error')
                return
            }
            const { data } = await response.json()
            setOn(data.on)
        } catch {
            showToast(t('error_generic'), 'error')
        }
    })

    return (
        <Page>
            <PageHeader title={t('portal_notification_preferences')} back={{ label: t('tax_position'), href: '/portal' }} />
            {deviceKey && <ThisDeviceCard api="/api/portal/notice-devices" publicKey={deviceKey} />}
            <Card title={deviceKey ? t('portal_notification_email_title') : undefined}>
                <label className="ui-choice" htmlFor={field}>
                    <input className="ui-check" id={field} type="checkbox" role="switch"
                        aria-describedby={`${field}-hint`} checked={on} disabled={saving.running}
                        onChange={event => save(event.target.checked)} />
                    {t('portal_notification_email')}
                </label>
                <p className="ui-hint" id={`${field}-hint`}>{t('portal_notification_email_hint')}</p>
            </Card>
        </Page>
    )
}
