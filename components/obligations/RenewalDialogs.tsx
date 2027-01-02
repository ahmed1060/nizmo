'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { calendarDay } from '@/lib/calendar-day'
import { dayText } from '@/lib/calendar-text'
import { clientName } from '@/lib/client-list'
import { countOf } from '@/lib/plural'
import { RECURRENCE_STYLE } from '@/lib/recurrence'
import { firstDayForAll, renewalDayFits, renewalDayText, renewalsAhead, RENEWALS_AT_ONCE_MAX, type RenewalPick } from '@/lib/renewals'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import type { TranslationKey } from '@/lib/translations'
import { useBusyAction } from '@/lib/useBusyAction'

/**
 * The renewals register's two dialogs (LATER_CHANGES_PLAN.md §7.86; DESIGN.md
 * §5.5), for one obligation or for several at once: the day of the next
 * renewal, from then on or for that one alone, and stopping it for good.
 */

/** How many of several are named; the rest are counted. */
const NAMED = 5

type Props = { items: RenewalPick[]; onClose: () => void; onDone: () => void }

/** Sends what's asked for all of these, so many at a time, and says how it went. */
function useRenewals({ items, onClose, onDone }: Props) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const counted = (n: number) => countOf(t, locale, n, 'obligations_of')

    const send = (method: 'PUT' | 'DELETE', body: object, said: (changed: number) => string) => action.run('save', async () => {
        let changed = 0, left = 0
        let problem: string | null = null
        for (let at = 0; at < items.length && !problem; at += RENEWALS_AT_ONCE_MAX) {
            const ids = items.slice(at, at + RENEWALS_AT_ONCE_MAX).map(i => i.id)
            try {
                const res = await fetch('/api/obligations/renewals', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, ...body }) })
                if (res.status === 401) {
                    showToast(SESSION_EXPIRED_MESSAGE, 'error')
                    redirectAfterSessionExpiry(router)
                    return
                }
                const answer = await res.json().catch(() => ({}))
                if (res.ok) {
                    changed += answer.data.changed
                    left += answer.data.left
                } else problem = answer.error || t('failed_save_generic')
            } catch {
                problem = t('failed_save_generic')
            }
        }
        if (changed > 0) showToast(left > 0 ? `${said(changed)} ${t('renewals_left').replace('{obligations}', counted(left))}` : said(changed), 'success')
        if (problem) showToast(problem, 'error')
        // Refused too: what stopped it is likely a change the page doesn't show yet.
        onDone()
    })
    return { t, locale, counted, send, action, close: () => { if (!action.running) onClose() } }
}

/** What's being changed: the one, with its client and how often, or the first few by name. */
function What({ items }: { items: RenewalPick[] }) {
    const { t, locale } = useLanguage()
    const client = (i: RenewalPick) => i.client && <bdi>{clientName(i.client, locale)}</bdi>
    const comma = locale === 'ar' ? '، ' : ', '
    if (items.length === 1) {
        const [item] = items
        return (
            <div>
                <p className="ui-renewal-what"><bdi>{item.title}</bdi></p>
                <p className="ui-hint">{client(item)}{item.client && comma}{t(RECURRENCE_STYLE[item.recurrence].labelKey as TranslationKey)}</p>
            </div>
        )
    }
    const more = items.length - NAMED
    return (
        <ul className="ui-renewal-names">
            {items.slice(0, NAMED).map(i => <li key={i.id}><bdi>{i.title}</bdi>{i.client && <span>{comma}{client(i)}</span>}</li>)}
            {more > 0 && <li><span>{t('renewals_more').replace('{count}', more.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))}</span></li>}
        </ul>
    )
}

export function ChangeRenewal({ items, today, ...on }: Props & { today: string }) {
    const { t, locale, counted, send, action, close } = useRenewals({ items, ...on })
    const [one] = items, many = items.length > 1
    // One opens on its next renewal as it is; several have no day in common to start from.
    const [day, setDay] = useState(many ? '' : one.next)
    const [once, setOnce] = useState(!many && one.once)
    const from = firstDayForAll(items)
    const fits = renewalDayFits(day, from)
    const text = (iso: string) => dayText(iso, locale)
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    // Back to its day of the month, its weekday, or its day of the year.
    const backTo = many ? t('renewals_back_many')
        : one.recurrence === 'WEEKLY' ? t('renewals_back_weekday').replace('{day}', calendarDay(one.usual).toLocaleDateString(intl, { weekday: 'long' }))
        : one.recurrence === 'MONTHLY' ? t('renewals_back_day').replace('{day}', (one.keeps ?? calendarDay(one.usual).getDate()).toLocaleString(intl))
        : t('renewals_back_date').replace('{date}', calendarDay(one.usual).toLocaleDateString(intl, { day: 'numeric', month: 'long' }))

    const save = () => {
        if (!fits) return
        void send('PUT', { day, once }, changed => many
            ? t('renewals_changed_many').replace('{obligations}', counted(changed)).replace('{date}', text(day))
            : t('renewals_changed').replace('{date}', text(day)))
    }

    return (
        <Dialog open onClose={close} className="ui-renewal-dialog"
            title={many ? t('renewals_change_title_many').replace('{obligations}', counted(items.length)) : t('renewals_change_title')}
            actions={<>
                <Button onClick={close} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="primary" busy={action.is('save')} disabled={action.running} aria-disabled={!fits || undefined} onClick={save}>{t('renewals_save')}</Button>
            </>}
        >
            <What items={items} />
            <p>{many ? t('renewals_stays_many') : t('renewals_stays').replace('{date}', text(one.current))}</p>
            <DatePickerSingle label={t('renewals_date')} value={day} onChange={setDay} minDate={from} disabled={action.running}
                hint={many ? t('renewals_first').replace('{date}', text(from)) : undefined} />
            {/* A daily one waits until the day either way. */}
            {items.some(i => i.recurrence !== 'DAILY') && (
                <Choice legend={t('renewals_reach')} name="renewal-reach" value={once ? 'once' : 'on'} onChange={v => setOnce(v === 'once')} options={[
                    { value: 'on', label: t('renewals_reach_on'), disabled: action.running },
                    { value: 'once', label: t('renewals_reach_once'), hint: backTo, disabled: action.running },
                ]} />
            )}
            {!many && fits && (
                <p className="ui-hint" aria-live="polite">
                    {t('renewals_ahead').replace('{dates}', renewalsAhead(one, day, once).map(d => renewalDayText(d, today, locale)).join(locale === 'ar' ? '، ' : ', '))}
                </p>
            )}
        </Dialog>
    )
}

export function StopRenewal({ items, ...on }: Props) {
    const { t, counted, send, action, close } = useRenewals({ items, ...on })
    const many = items.length > 1
    const stop = () => send('DELETE', {}, changed => many ? t('renewals_stopped_many').replace('{obligations}', counted(changed)) : t('renewals_stopped'))
    return (
        <Dialog open onClose={close} className="ui-renewal-dialog"
            title={many ? t('renewals_stop_title_many').replace('{obligations}', counted(items.length)) : t('renewals_stop_title')}
            actions={<>
                <Button onClick={close} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="danger" busy={action.is('save')} disabled={action.running} onClick={() => { void stop() }}>{t('renewals_stop')}</Button>
            </>}
        >
            <What items={items} />
            <p>{t(many ? 'renewals_stop_body_many' : 'renewals_stop_body')}</p>
        </Dialog>
    )
}
