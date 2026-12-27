'use client'

import { useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { Button, Card, Dialog, Row, StatusBadge } from '@/components/ui'

/**
 * Who sets a company's tax server up (TAX_SERVER_PLAN.md): the Super Admin's
 * switch, on the Client portal tab above Tax server, as the fingerprint
 * terminals' is on Attendance (TerminalsSetupCard). Off, the Super Admin
 * alone does; on, those in the company holding Set up the tax server do.
 * Turning it on asks first: what the server sends, clients see. Turning it
 * off doesn't, since it stops nothing already set up.
 */
export default function TaxServerSetupCard({ companyId, on, onSaved }: {
    companyId: string
    on: boolean
    onSaved: (next: { taxServerSetupByCompany: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [saving, setSaving] = useState(false)
    const [asking, setAsking] = useState(false)

    /** Whether it saved: a failed save leaves the dialog open, to try again or cancel. */
    const save = async (next: boolean): Promise<boolean> => {
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'client_portal', taxServerSetupByCompany: next }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return false
            }
            onSaved({ taxServerSetupByCompany: next })
            showToast(t('settings_saved_success'), 'success')
            return true
        } catch {
            showToast(t('error_generic'), 'error')
            return false
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('tax_server_setup_title')}>
            <ul className="ui-rows ui-rows-flush" aria-label={t('tax_server_setup_title')}>
                <Row
                    title={t('tax_server_setup_label')}
                    detail={t(on ? 'tax_server_setup_on_hint' : 'tax_server_setup_off_hint')}
                    end={<>
                        <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'tax_server_setup_on_badge' : 'tax_server_setup_off_badge')}</StatusBadge>
                        {on
                            ? <Button size="sm" busy={saving} onClick={() => { void save(false) }}>{t('settings_turn_off')}</Button>
                            : <Button size="sm" variant="primary" disabled={saving} onClick={() => setAsking(true)}>{t('tax_server_setup_turn_on')}</Button>}
                    </>}
                />
            </ul>
            <Dialog
                open={asking}
                onClose={() => { if (!saving) setAsking(false) }}
                title={t('tax_server_setup_confirm_title')}
                actions={<>
                    <Button onClick={() => setAsking(false)} disabled={saving}>{t('cancel')}</Button>
                    <Button variant="primary" busy={saving} onClick={async () => {
                        if (await save(true)) setAsking(false)
                    }}>{t('tax_server_setup_turn_on')}</Button>
                </>}
            >
                <p>{t('tax_server_setup_confirm_msg')}</p>
            </Dialog>
        </Card>
    )
}
