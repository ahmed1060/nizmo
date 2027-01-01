'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Button, Card, Dialog, Row, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { refusalOf } from '@/lib/api-error-text'
import { fetcher } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'

type Switch = 'taskLocationAppCheck' | 'showTaskLocationSigns'

/**
 * The two switches of the trial of task locations (LATER_CHANGES_PLAN.md
 * §7.83), at the foot of the Super Admin's page: Google's and Apple's check
 * of the app, on, and turned off when their service is down; and the mark on
 * the tasks' pages, hidden until the checks are trusted. Showing it asks
 * first, as it reaches every company's reviewers; the rest changes what the
 * Super Admin alone sees.
 */
export default function TaskLocationSwitches() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const { data, error, isValidating, mutate } = useSWR<{ data: Record<Switch, boolean> }>('/api/system-settings', fetcher)
    const [saving, setSaving] = useState<Switch | null>(null)
    const [asking, setAsking] = useState(false)
    const settings = data?.data

    /** Whether it saved: a failed save leaves the question open, to try again or cancel. */
    const save = async (key: Switch, on: boolean): Promise<boolean> => {
        setSaving(key)
        try {
            const res = await fetch('/api/system-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: on }) })
            if (!res.ok) {
                showToast(await refusalOf(res, t('error_generic')), 'error')
                return false
            }
            await mutate()
            showToast(t('settings_saved_success'), 'success')
            return true
        } catch {
            showToast(t('error_generic'), 'error')
            return false
        } finally {
            setSaving(null)
        }
    }

    if (!settings) {
        return error ? <Card><p className="ui-card-note" role="status">{t('tloc_switches_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p></Card> : null
    }

    const row = (key: Switch, title: TranslationKey, hint: TranslationKey, press: (on: boolean) => void) => {
        const on = settings[key]
        const act = t(on ? 'settings_turn_off' : 'settings_turn_on')
        return (
            <Row
                title={t(title)}
                detail={<span>{t(hint)}</span>}
                end={<>
                    <StatusBadge tone={on ? 'good' : 'neutral'}>{t(on ? 'att_term_setup_on_badge' : 'att_term_setup_off_badge')}</StatusBadge>
                    <Button size="sm" variant={on ? 'secondary' : 'primary'} aria-label={`${act}: ${t(title)}`} disabled={saving !== null} busy={saving === key && !asking} onClick={() => press(!on)}>{act}</Button>
                </>}
            />
        )
    }

    return (
        <Card>
            <ul className="ui-rows ui-rows-flush ui-location-switches" aria-label={t('tloc_switches')}>
                {row('taskLocationAppCheck', 'tloc_app_switch', settings.taskLocationAppCheck ? 'tloc_app_switch_on' : 'tloc_app_switch_off', on => { void save('taskLocationAppCheck', on) })}
                {row('showTaskLocationSigns', 'tloc_mark_switch', 'tloc_mark_switch_hint', on => { if (on) setAsking(true); else void save('showTaskLocationSigns', false) })}
            </ul>
            <Dialog
                open={asking}
                onClose={() => { if (!saving) setAsking(false) }}
                title={t('tloc_mark_ask')}
                actions={<>
                    <Button onClick={() => setAsking(false)} disabled={saving !== null}>{t('cancel')}</Button>
                    <Button variant="primary" busy={saving !== null} onClick={async () => { if (await save('showTaskLocationSigns', true)) setAsking(false) }}>{t('tloc_mark_show')}</Button>
                </>}
            >
                <p>{t('tloc_mark_ask_body')}</p>
            </Dialog>
        </Card>
    )
}
