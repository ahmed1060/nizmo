'use client'

import { useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { Button, Card, Row, StatusBadge } from '@/components/ui'

/**
 * Task check-ins (LATER_CHANGES_PLAN.md §7.24, 24a; DESIGN.md, A task's
 * check-in as attendance): a company's switch, on the Attendance tab under
 * Permission hours left, for whether a task's location marked Correct counts
 * as a fingerprint, at the time it was taken. Off unless turned on. Only a
 * location sent while it's on counts, so turning it changes no day before.
 *
 * One row with the On or Off badge and Turn on or Turn off, as the company's
 * other switches are. Neither asks first.
 */
export default function TaskCheckInsCard({ companyId, on, readOnly = false, onSaved }: {
    companyId: string
    on: boolean
    /** Shown, not changed: someone who may only look at the tab. */
    readOnly?: boolean
    onSaved: (next: { taskCheckInsCount: boolean }) => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [saving, setSaving] = useState(false)

    const save = async (next: boolean) => {
        setSaving(true)
        try {
            const res = await fetch('/api/company-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, tab: 'attendance', taskCheckInsCount: next }),
            })
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
                return
            }
            onSaved({ taskCheckInsCount: next })
            showToast(t('settings_saved_success'), 'success')
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card title={t('task_check_ins_title')}>
            <ul className="ui-rows ui-rows-flush" aria-label={t('task_check_ins_title')}>
                <Row
                    title={t('task_check_ins_label')}
                    // In one piece: a row's second line sets its pieces apart.
                    detail={<span>{t(on ? 'task_check_ins_on_hint' : 'task_check_ins_off_hint')}</span>}
                    end={<>
                        <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'task_check_ins_on_badge' : 'task_check_ins_off_badge')}</StatusBadge>
                        {!readOnly && (on
                            ? <Button size="sm" busy={saving} onClick={() => { void save(false) }}>{t('settings_turn_off')}</Button>
                            : <Button size="sm" variant="primary" busy={saving} onClick={() => { void save(true) }}>{t('settings_turn_on')}</Button>)}
                    </>}
                />
            </ul>
        </Card>
    )
}
