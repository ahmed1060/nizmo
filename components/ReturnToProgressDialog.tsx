'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Dialog, Field, TextArea, TextInput } from '@/components/ui'
import SafeDate from '@/components/SafeDate'
import { apiErrorText } from '@/lib/api-error-text'
import { countingDeadline, extendedDeadline, EXTEND_DAYS_MAX, EXTEND_REASON_MAX, moreTimeReasonOf, redoDaysOf } from '@/lib/deadline-extension'
import { redirectAfterSessionExpiry, SESSION_EXPIRED_MESSAGE } from '@/lib/session-expired'
import { useBusyAction } from '@/lib/useBusyAction'
import { useNow } from '@/lib/useNow'

export default function ReturnToProgressDialog({ kind, revertUrl, item, timeZone, onClose }: {
    kind: 'task' | 'obligation'
    revertUrl: () => string
    item: Parameters<typeof countingDeadline>[0]
    timeZone: string
    onClose: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const [reason, setReason] = useState('')
    const [days, setDays] = useState('')
    const now = new Date(useNow())
    const past = countingDeadline(item).getTime() <= now.getTime()
    const extension = redoDaysOf(past ? days : '')
    const next = extension?.days ? extendedDeadline(item, extension.days, timeZone, now) : null
    const text = moreTimeReasonOf(reason)
    const failure = t(kind === 'task' ? 'failed_revert_task' : 'failed_revert_obligation')

    async function sendBack() {
        if (!text || !extension) return
        try {
            const res = await fetch(revertUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: text, days: extension.days }),
            })
            if (res.status === 401) {
                showToast(SESSION_EXPIRED_MESSAGE, 'error')
                redirectAfterSessionExpiry(router)
                return
            }
            if (!res.ok) {
                showToast(apiErrorText(await res.text(), failure), 'error')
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
            <Button variant="primary" busy={action.running} disabled={!text || !extension || action.running}
                onClick={() => { void action.run('revert', sendBack) }}>{t('return_to_in_progress')}</Button>
        </>}>
        <p>{t(kind === 'task' ? 'task_revert_body' : 'obligation_revert_body')}</p>
        <Field label={t('work_revert_reason')}>{p => <TextArea {...p} name="reason" required value={reason}
            maxLength={EXTEND_REASON_MAX} rows={3} onChange={e => setReason(e.target.value)} />}</Field>
        {past && <Field label={t('work_revert_days')} hint={t('obligation_extend_days_hint')}>{p => <TextInput {...p}
            name="days" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
            value={days} onChange={e => setDays(e.target.value)} />}</Field>}
        {next && <p className="ui-hint" aria-live="polite">
            {t('obligation_extend_new').split('{date}')[0]}<SafeDate date={next} locale={locale} showTime />{t('obligation_extend_new').split('{date}')[1]}
        </p>}
    </Dialog>
}
