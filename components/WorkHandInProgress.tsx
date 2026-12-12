'use client'

import SafeDate from '@/components/SafeDate'
import { Card, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { countsAsHandIn, handInHistory, latestHandIns, requiredAssigneeIds } from '@/lib/assignee-hand-ins'
import { peopleInOrder, personName, type PersonNames } from '@/lib/names'

type Person = PersonNames & { id: string; status?: string }

export default function WorkHandInProgress({ people = [], saved, status }: {
    people?: Person[]
    saved: unknown
    status: string
}) {
    const { t, locale } = useLanguage()
    const activeIds = new Set(requiredAssigneeIds(people))
    const active = people.filter(person => activeIds.has(person.id))
    const latest = latestHandIns(saved)
    const history = handInHistory(saved).filter(event => event.submittedAt !== null)
    const showProgress = active.length > 0 && ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION'].includes(status)
    if (!showProgress && !history.length) return null

    const count = active.filter(person => status === 'PENDING_CONFIRMATION' || countsAsHandIn(latest.get(person.id))).length
    const number = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const names = new Map(active.map(person => [person.id, personName(person, locale)]))
    const historyList = history.length > 0 && (
        <ul className="ui-rows">
            {[...history].reverse().map((event, index) => <li key={`${event.assigneeId}-${event.submittedAt}-${index}`}>
                <div className="ui-row">
                    <div>
                        <bdi>{names.get(event.assigneeId) ?? event.assigneeName ?? t('work_former_assignee')}</bdi>
                        {event.note && <p className="ui-hint"><bdi>{event.note}</bdi></p>}
                    </div>
                    {event.submittedAt && <SafeDate date={event.submittedAt} locale={locale} showTime />}
                </div>
            </li>)}
        </ul>
    )
    if (!showProgress) return <Card title={t('work_hand_in_history')}>{historyList}</Card>

    return <Card title={t('work_hand_in_progress_title')}>
        <p className="ui-hint" role="status">
            {t('work_hand_in_progress_count').replace('{done}', number.format(count)).replace('{total}', number.format(active.length))}
        </p>
        <ul className="ui-rows">
            {peopleInOrder(active, locale).map(person => {
                const event = latest.get(person.id)
                const submitted = status === 'PENDING_CONFIRMATION' || countsAsHandIn(event)
                const label = submitted ? event?.late ? 'work_hand_in_late' : 'work_hand_in_done'
                    : event?.resubmission ? 'work_hand_in_redo' : 'work_hand_in_waiting'
                return <li key={person.id}>
                    <div className="ui-row">
                        <div>
                            <bdi>{personName(person, locale)}</bdi>
                            {submitted && event?.submittedAt && <p className="ui-hint"><SafeDate date={event.submittedAt} locale={locale} showTime /></p>}
                        </div>
                        <StatusBadge tone={submitted && !event?.late ? 'good' : 'waiting'}>{t(label)}</StatusBadge>
                    </div>
                </li>
            })}
        </ul>
        {historyList && <details>
            <summary>{t('work_hand_in_history')}</summary>
            {historyList}
        </details>}
    </Card>
}
