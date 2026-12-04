'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import SafeDate from '@/components/SafeDate'
import { Button, Dialog, Field, TextArea, TextInput } from '@/components/ui'
import { useBusyAction } from '@/lib/useBusyAction'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import { EXTEND_DAYS_MAX, EXTEND_REASON_MAX, extendDaysOf, extendedDeadline } from '@/lib/deadline-extension'
import { nextOccurrence } from '@/lib/recurrence'
import { useNow } from '@/lib/useNow'

/**
 * Extending an obligation's or a task's deadline (LATER_CHANGES_PLAN.md
 * §7.34, 34a-1 and 34a-2; DESIGN.md, Extending an obligation's deadline,
 * Extending a task's deadline): the days, 1 to 30, 3 to start, an optional
 * reason, and the new date as the days change, counted on the company's
 * clock. A repeating obligation whose next is due before that date says so
 * before it's saved; a task doesn't repeat.
 */
export default function ExtendDeadlineDialog({ item, endpoint, timeZone, now, open, onClose }: {
    item: { deadline: string | Date; extendedTo?: string | Date | null; recurrence?: string | null }
    /** Where it's saved: the obligation's or the task's extend route. */
    endpoint: () => string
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
    // Today as it is: the page's clock stops once its deadline has passed, so a page left open
    // overnight would count from yesterday. The page draws this only while it's open, so the
    // clock is read as it opens, then each minute, and the preview stays on the day the server
    // saves from (review on PR 477).
    const today = Math.max(now, useNow())
    const counted = extendDaysOf(days)
    const to = counted === null ? null : extendedDeadline(item, counted, timeZone, new Date(today))
    // Its next repeat is worked out from the deadline as set, never the extension.
    const next = item.recurrence && item.recurrence !== 'ONE_TIME' ? nextOccurrence(new Date(item.deadline), item.recurrence) : null
    const nextFirst = !!(to && next && next.getTime() < to.getTime())

    const extend = async () => {
        const res = await fetch(endpoint(), {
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
        showToast(t('obligation_extend_done'), 'success')
        onClose()
        router.refresh()
    }

    return (
        <Dialog
            open={open}
            onClose={() => { if (!action.running) onClose() }}
            title={t('obligation_extend_title')}
            actions={<>
                <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="primary" busy={action.is('extend')} aria-disabled={counted === null || undefined}
                    disabled={action.running}
                    onClick={() => { if (counted !== null) void action.run('extend', extend) }}>
                    {t('obligation_extend_confirm')}
                </Button>
            </>}
        >
            <Field label={t('obligation_extend_days')} hint={t('obligation_extend_days_hint')}>{p => (
                <TextInput {...p} name="days" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
                    value={days} onChange={e => setDays(e.target.value)} />
            )}</Field>
            <Field label={t('obligation_extend_reason')}>{p => (
                <TextArea {...p} name="reason" rows={2} maxLength={EXTEND_REASON_MAX} autoComplete="off"
                    value={reason} onChange={e => setReason(e.target.value)} />
            )}</Field>
            {to && (
                <p className="ui-hint" aria-live="polite">
                    {t('obligation_extend_new').split('{date}')[0]}<SafeDate date={to} locale={locale} />{t('obligation_extend_new').split('{date}')[1]}
                </p>
            )}
            {nextFirst && next && (
                <p className="ui-hint ui-hint-waiting" role="status">
                    {t('obligation_extend_next_first').split('{date}')[0]}<SafeDate date={next} locale={locale} />{t('obligation_extend_next_first').split('{date}')[1]}
                </p>
            )}
        </Dialog>
    )
}
