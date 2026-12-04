'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import SafeDate from '@/components/SafeDate'
import { Button, Dialog, Field, TextArea, TextInput } from '@/components/ui'
import { useBusyAction } from '@/lib/useBusyAction'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import { EXTEND_DAYS_MAX, EXTEND_REASON_MAX, extendDaysOf, extendedDeadline, moreTimeReasonOf } from '@/lib/deadline-extension'
import { useNow } from '@/lib/useNow'

/**
 * Asking for more time on one's own obligation (LATER_CHANGES_PLAN.md §7.34,
 * 34b-1; DESIGN.md, Asking for more time on an obligation), or on one's own
 * task (34b-2), sent to `askUrl`: the days, 1 to 30, 3 to start, a reason, needed, and the date it would be if approved today,
 * counted on the company's clock as Extend deadline counts it. Whoever may
 * extend it decides, on the Requests page.
 */
export default function AskMoreTime({ item, askUrl, timeZone, now, open, onClose }: {
    item: { deadline: string | Date; extendedTo?: string | Date | null }
    askUrl: () => string
    timeZone: string
    now: number
    open: boolean
    onClose: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const [days, setDays] = useState('3')
    const [reason, setReason] = useState('')
    // Today as it is, as Extend deadline's dialog reads it: the page's clock stops at its deadline.
    const today = Math.max(now, useNow())
    const counted = extendDaysOf(days)
    const to = counted === null ? null : extendedDeadline(item, counted, timeZone, new Date(today))
    const ready = counted !== null && !!moreTimeReasonOf(reason)

    const ask = async () => {
        const res = await fetch(askUrl(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ days: counted, reason }),
        })
        if (res.status === 401) {
            showToast(SESSION_EXPIRED_MESSAGE, 'error')
            redirectAfterSessionExpiry(router)
            return
        }
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            showToast(data.error || t('failed_save_generic'), 'error')
            return
        }
        showToast(t('more_time_sent'), 'success')
        onClose()
        router.refresh()
    }

    return (
        <Dialog
            open={open}
            onClose={() => { if (!action.running) onClose() }}
            title={t('more_time_title')}
            actions={<>
                <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="primary" busy={action.is('ask')} aria-disabled={!ready || undefined}
                    disabled={action.running}
                    onClick={() => { if (ready) void action.run('ask', ask) }}>
                    {t('more_time_send')}
                </Button>
            </>}
        >
            <Field label={t('more_time_days')} hint={t('obligation_extend_days_hint')}>{p => (
                <TextInput {...p} name="days" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
                    value={days} onChange={e => setDays(e.target.value)} />
            )}</Field>
            <Field label={t('more_time_reason')}>{p => (
                <TextArea {...p} name="reason" rows={2} maxLength={EXTEND_REASON_MAX} autoComplete="off" required
                    value={reason} onChange={e => setReason(e.target.value)} />
            )}</Field>
            {to && (
                <p className="ui-hint" aria-live="polite">
                    {t('more_time_preview').split('{date}')[0]}<SafeDate date={to} locale={locale} />{t('more_time_preview').split('{date}')[1]}
                </p>
            )}
        </Dialog>
    )
}
