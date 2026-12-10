'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Dialog, Field, TextArea, TextInput } from '@/components/ui'
import { apiErrorText } from '@/lib/api-error-text'
import { countingDeadline, extendedDeadline, EXTEND_DAYS_MAX, EXTEND_REASON_MAX, moreTimeReasonOf, redoDaysOf } from '@/lib/deadline-extension'
import { redirectAfterSessionExpiry, SESSION_EXPIRED_MESSAGE } from '@/lib/session-expired'
import { useBusyAction } from '@/lib/useBusyAction'
import { useNow } from '@/lib/useNow'
import { useDeadlineClock } from '@/lib/useDeadlineClock'
import { reopenDeadlineMode } from '@/lib/work-reopen'

export default function ReturnToProgressDialog({ kind, revertUrl, item, timeZone, onClose }: {
    kind: 'task' | 'obligation'
    revertUrl: () => string
    item: Parameters<typeof reopenDeadlineMode>[0]
    timeZone: string
    onClose: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const [reason, setReason] = useState('')
    const [days, setDays] = useState('')
    const current = countingDeadline(item)
    const minute = useNow()
    const now = new Date(useDeadlineClock(current.getTime(), minute))
    const mode = reopenDeadlineMode(item, now.getTime())
    const extension = redoDaysOf(mode === 'extend' ? days : '')
    const next = extension?.days ? extendedDeadline(item, extension.days, timeZone, now) : null
    const date = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
        dateStyle: 'medium', timeStyle: 'short', timeZone,
    })
    const text = moreTimeReasonOf(reason)
    const ready = text && extension && mode !== 'blocked' && (mode !== 'extend' || next)
    const failure = t(kind === 'task' ? 'failed_revert_task' : 'failed_revert_obligation')

    async function sendBack() {
        if (!ready) return
        try {
            const res = await fetch(revertUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: text, days: extension?.days ?? null }),
            })
            if (res.status === 401) {
                showToast(SESSION_EXPIRED_MESSAGE, 'error')
                redirectAfterSessionExpiry(router)
                return
            }
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), failure), 'error')
                if (res.status === 409) router.refresh()
                return
            }
            showToast(t(kind === 'task' ? 'task_reverted_success' : 'obligation_reverted_success'), 'success')
            onClose()
            router.refresh()
        } catch {
            showToast(failure, 'error')
        }
    }

    return <Dialog open title={t('return_to_in_progress')}
        onClose={() => { if (!action.running) onClose() }}
        actions={<>
            <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
            <Button variant="primary" busy={action.running} disabled={!ready || action.running}
                onClick={() => { void action.run('revert', sendBack) }}>{t('return_to_in_progress')}</Button>
        </>}>
        <p>{t(kind === 'task' ? 'task_revert_body' : 'obligation_revert_body')}</p>
        <Field label={t('work_revert_reason')}>{p => <TextArea {...p} name="reason" required value={reason}
            maxLength={EXTEND_REASON_MAX} rows={3} onChange={e => setReason(e.target.value)} />}</Field>
        {mode === 'extend' && <p className="ui-hint">{t('work_revert_current_deadline').replace('{date}', date.format(current))}</p>}
        {mode === 'extend' && <Field label={t('work_revert_days')} hint={t('obligation_extend_days_hint')}>{p => <TextInput {...p}
            name="days" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
            required value={days} onChange={e => setDays(e.target.value)} />}</Field>}
        {next && <p className="ui-hint" aria-live="polite">
            {t('obligation_extend_new').replace('{date}', date.format(next))}
        </p>}
    </Dialog>
}
