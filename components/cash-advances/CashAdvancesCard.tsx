'use client'

import { useState } from 'react'
import { useSWRConfig } from 'swr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Card, Dialog, Row, StatusBadge } from '@/components/ui'
import { refusalText } from '@/lib/cash-advances'

type Switches = { cashAdvancesAllowed: boolean; cashAdvancesOn: boolean; cashAdvancesForPurposes: boolean }

/**
 * Cash advances' switches, on Company Settings' General tab (CLIENTS_PLAN.md
 * §7.6): the Super Admin allows them for the company, which switches them
 * on, and its Admin switches them off and on again. Neither goes off while
 * anyone holds advance money, and the card says how much is held.
 */
export default function CashAdvancesCard({ companyId, allowed, on, forPurposes, held, heldForPurposes, superAdmin, readOnly, onSaved }: {
    companyId: string
    allowed: boolean
    on: boolean
    /** Custody for a task or a client (LATER_CHANGES_PLAN.md §7.42), off to start. */
    forPurposes: boolean
    /** What the company's people hold between them. */
    held: number
    /** What they hold for tasks and clients. */
    heldForPurposes: number
    superAdmin: boolean
    readOnly: boolean
    onSaved: (next: Partial<Switches>) => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { mutate } = useSWRConfig()
    const [saving, setSaving] = useState(false)
    const [switchingOff, setSwitchingOff] = useState<keyof Switches | null>(null)

    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const holding = held > 0

    const save = async (next: Partial<Switches>) => {
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'general', ...next }),
            })
            const answer = await res.json().catch(() => null)
            if (!res.ok) {
                showToast(refusalText(t, answer), 'error')
                return
            }
            onSaved(next)
            showToast(t('settings_saved_success'), 'success')
            // My cash advance in the side bar, at once.
            void mutate('/api/company-settings/visible')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    const badge = (value: boolean, yes: string, no: string) => <StatusBadge tone={value ? 'good' : 'neutral'}>{value ? yes : no}</StatusBadge>
    const offButton = (field: keyof Switches, label: string, held = holding) => (
        <Button size="sm" disabled={readOnly || saving || held} onClick={() => setSwitchingOff(field)}>{label}</Button>
    )
    const purposes = switchingOff === 'cashAdvancesForPurposes'

    return (
        <Card title={t('advances_settings_title')}>
            <p className="ui-card-note">{t('advances_settings_hint')}</p>
            <ul className="ui-rows ui-rows-flush" aria-label={t('advances_settings_title')}>
                {superAdmin && (
                    <Row
                        title={t('advances_allow_label')}
                        detail={t('advances_allow_hint')}
                        end={<>
                            {badge(allowed, t('advances_allowed'), t('advances_not_allowed'))}
                            {allowed
                                ? offButton('cashAdvancesAllowed', t('advances_stop_allowing'))
                                : <Button size="sm" variant="primary" busy={saving} disabled={readOnly} onClick={() => { void save({ cashAdvancesAllowed: true, cashAdvancesOn: true }) }}>{t('advances_allow')}</Button>}
                        </>}
                    />
                )}
                {allowed && (
                    <Row
                        title={t('advances_use_label')}
                        detail={holding ? t('advances_held_note').replace('{amount}', money(held)) : t('advances_use_hint')}
                        end={<>
                            {badge(on, t('advances_on'), t('advances_off_badge'))}
                            {on
                                ? offButton('cashAdvancesOn', t('advances_switch_off'))
                                : <Button size="sm" variant="primary" busy={saving} disabled={readOnly} onClick={() => { void save({ cashAdvancesOn: true }) }}>{t('advances_switch_on')}</Button>}
                        </>}
                    />
                )}
                {allowed && on && (
                    <Row
                        title={t('advances_purposes_label')}
                        detail={heldForPurposes > 0 ? t('advances_purposes_held_note').replace('{amount}', money(heldForPurposes)) : t('advances_purposes_hint')}
                        end={<>
                            {badge(forPurposes, t('advances_on'), t('advances_off_badge'))}
                            {forPurposes
                                ? offButton('cashAdvancesForPurposes', t('advances_switch_off'), heldForPurposes > 0)
                                : <Button size="sm" variant="primary" busy={saving} disabled={readOnly} onClick={() => { void save({ cashAdvancesForPurposes: true }) }}>{t('advances_switch_on')}</Button>}
                        </>}
                    />
                )}
            </ul>
            {/* The building blocks' dialog (company settings part 1): it stays
                open, its button busy, until the switch is saved. */}
            <Dialog
                open={!!switchingOff}
                onClose={() => { if (!saving) setSwitchingOff(null) }}
                title={t(switchingOff === 'cashAdvancesAllowed' ? 'advances_stop_allowing' : 'advances_switch_off')}
                actions={<>
                    <Button onClick={() => setSwitchingOff(null)} disabled={saving}>{t('cancel')}</Button>
                    <Button variant="danger" busy={saving} onClick={async () => {
                        if (switchingOff) await save({ [switchingOff]: false })
                        setSwitchingOff(null)
                    }}>
                        {t(switchingOff === 'cashAdvancesAllowed' ? 'advances_stop_allowing' : 'advances_switch_off')}
                    </Button>
                </>}
            >
                <p>{t(purposes ? 'advances_purposes_switch_off_question' : 'advances_switch_off_question')}</p>
            </Dialog>
        </Card>
    )
}
