'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, Card, EmptyState, Row, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { clientMfaPolicyApi, taxEmailsApi } from '@/lib/client-message-pages'

/** The company switches for urgent client notifications and required two-factor. */
export default function TaxEmailsCard({ companyId, superAdmin, security = false }: { companyId: string; superAdmin: boolean; security?: boolean }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    // The company named, for the Super Admin; their own, which the server reads, for its people.
    const scope = superAdmin ? companyId : null
    const title = t(security ? 'portal_security_policy_title' : 'cmsg_emails_title')
    const { data, error, isValidating, mutate } = useSWR<{ data: { on: boolean } }>(security ? clientMfaPolicyApi(scope) : taxEmailsApi(scope), fetcher)
    const on = data?.data?.on
    const [saving, setSaving] = useState(false)

    const turn = async (next: boolean) => {
        setSaving(true)
        try {
            const res = await fetch(security ? clientMfaPolicyApi(scope) : taxEmailsApi(scope), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ on: next }),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok || typeof body?.data?.on !== 'boolean') {
                showToast(typeof body?.error === 'string' && body.error ? body.error : t('error_generic'), 'error')
                return
            }
            // As the server kept it.
            await mutate({ data: { on: body.data.on } }, { revalidate: false })
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={title}>
            {on === undefined ? (
                error ? (
                    <EmptyState icon={WarningCircleIcon} title={t(security ? 'portal_security_policy_load_failed' : 'cmsg_emails_load_failed')} detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                ) : (
                    <div role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )
            ) : (
                <ul className="ui-rows ui-rows-flush ui-cmsg-emails" aria-label={title}>
                    <Row
                        title={t(security ? 'portal_security_policy_label' : 'cmsg_emails_label')}
                        detail={t(security ? 'portal_security_policy_hint' : 'cmsg_emails_hint')}
                        end={<>
                            <StatusBadge tone={on ? 'good' : 'neutral'}>{security ? t(on ? 'portal_security_policy_required' : 'portal_security_policy_optional') : t(on ? 'cmsg_emails_on' : 'cmsg_emails_off')}</StatusBadge>
                            {on
                                ? <Button size="sm" busy={saving} onClick={() => { void turn(false) }}>{t('settings_turn_off')}</Button>
                                : <Button size="sm" variant="primary" busy={saving} onClick={() => { void turn(true) }}>{t('settings_turn_on')}</Button>}
                        </>}
                    />
                </ul>
            )}
        </Card>
    )
}
