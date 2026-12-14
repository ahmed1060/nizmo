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
import { countsAsHandIn, latestHandIns, requiredAssigneeIds, resubmissionCandidates } from '@/lib/assignee-hand-ins'
import SafeDate from '@/components/SafeDate'
import { peopleInOrder, personName, type PersonNames } from '@/lib/names'
import { reopenDeadlineMode } from '@/lib/work-reopen'

export default function ReturnToProgressDialog({ kind, revertUrl, item, timeZone, onClose }: {
    kind: 'task' | 'obligation'
    revertUrl: () => string
    item: Omit<Parameters<typeof reopenDeadlineMode>[0], "assignees"> & { assignees?: (PersonNames & { id: string; status?: string })[] }
    timeZone: string
    onClose: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const [reason, setReason] = useState('')
    const [days, setDays] = useState('')
    const [picked, setPicked] = useState<string[]>([])
    const people = item.assignees ?? []
    const candidateIds = resubmissionCandidates({ ...item, assignees: people })
    const candidates = peopleInOrder(people.filter(person => candidateIds.includes(person.id)), locale)
    const selected = candidateIds.filter(id => picked.includes(id))
    const adding = item.status === 'IN_PROGRESS'
    const latest = latestHandIns(item.assigneeHandIns)
    // Already asked in this round: shown ticked and fixed, so the list is the whole team (approved mockup).
    const alreadyAsked = adding ? peopleInOrder(people.filter(person => requiredAssigneeIds([person]).length > 0
        && !candidateIds.includes(person.id) && latest.get(person.id)?.resubmission === true), locale) : []
    const label = t(adding ? 'work_resubmission_action' : 'return_to_in_progress')
    const chosen = peopleInOrder(people.filter(person => selected.includes(person.id)), locale)
    // The button says who is asked: one name, or how many.
    const sendLabel = chosen.length === 1 ? t('work_resubmission_ask_one').replace('{name}', personName(chosen[0], locale))
        : chosen.length > 1 ? t('work_resubmission_ask_many').replace('{count}', new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-GB').format(chosen.length))
            : label
    const seen = chosen.length === 1 ? t('work_revert_reason_seen_one').replace('{name}', personName(chosen[0], locale))
        : chosen.length > 1 ? t('work_revert_reason_seen_many') : null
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
    const ready = text && extension && (!people.length || selected.length > 0) && mode !== 'blocked' && (mode !== 'extend' || next)
    const failure = t(kind === 'task' ? 'failed_revert_task' : 'failed_revert_obligation')

    async function sendBack() {
        if (!ready) return
        try {
            const res = await fetch(revertUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: text, days: extension?.days ?? null, assigneeIds: selected, expectedStatus: item.status }),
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
            showToast(t(adding ? 'work_resubmission_sent' : kind === 'task' ? 'task_reverted_success' : 'obligation_reverted_success'), 'success')
            onClose()
            router.refresh()
        } catch {
            showToast(failure, 'error')
        }
    }

    return <Dialog open title={label}
        onClose={() => { if (!action.running) onClose() }}
        actions={<>
            <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
            <Button variant="primary" busy={action.running} disabled={!ready || action.running}
                onClick={() => { void action.run('revert', sendBack) }}>{sendLabel}</Button>
        </>}>
        <p>{t(adding ? 'work_resubmission_more_body' : kind === 'task' ? 'task_revert_body' : 'obligation_revert_body')}</p>
        {people.length > 0 && <fieldset className="ui-fieldset" disabled={action.running}>
            <legend>{t('work_resubmission_people')}</legend>
            {candidates.length > 0 && <Button onClick={() => setPicked(selected.length === candidateIds.length ? [] : candidateIds)}>
                {t(selected.length === candidateIds.length ? 'work_resubmission_clear' : 'work_resubmission_select_all')}
            </Button>}
            {candidates.map(person => {
                const event = latest.get(person.id)
                const handedIn = event?.submittedAt && countsAsHandIn(event) ? event : null
                return <label key={person.id} className="ui-choice">
                    <input type="checkbox" className="ui-check" checked={selected.includes(person.id)}
                        onChange={change => setPicked(change.target.checked ? [...selected, person.id] : selected.filter(id => id !== person.id))} />
                    <span className="ui-choice-text">
                        <bdi>{personName(person, locale)}</bdi>
                        {handedIn?.submittedAt && <span className="ui-hint">
                            {t(handedIn.late ? 'work_hand_in_late' : 'work_hand_in_done')}{locale === 'ar' ? '، ' : ', '}
                            <SafeDate date={handedIn.submittedAt} locale={locale} showTime={false} />
                        </span>}
                    </span>
                </label>
            })}
            {alreadyAsked.map(person => <label key={person.id} className="ui-choice">
                <input type="checkbox" className="ui-check" checked disabled readOnly />
                <span className="ui-choice-text">
                    <bdi>{personName(person, locale)}</bdi>
                    <span className="ui-hint">{t('work_resubmission_already_asked')}</span>
                </span>
            </label>)}
        </fieldset>}
        <Field label={t('work_revert_reason')} hint={seen ?? undefined}>{p => <TextArea {...p} name="reason" required value={reason}
            maxLength={EXTEND_REASON_MAX} rows={3} onChange={e => setReason(e.target.value)} />}</Field>
        {mode === 'extend' && <p className="ui-hint">{t('work_revert_deadline_passed').replace('{date}', date.format(current))}</p>}
        {mode === 'extend' && <Field label={t('work_revert_days')} hint={t('obligation_extend_days_hint')}>{p => <TextInput {...p}
            name="days" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
            required value={days} onChange={e => setDays(e.target.value)} />}</Field>}
        {next && <p className="ui-hint" aria-live="polite">
            {t('obligation_extend_new').replace('{date}', date.format(next))}
        </p>}
    </Dialog>
}
