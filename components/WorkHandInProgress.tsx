'use client'

import SafeDate from '@/components/SafeDate'
import { Card, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { countsAsHandIn, latestHandIns } from '@/lib/assignee-hand-ins'
import { peopleInOrder, personName, type PersonNames } from '@/lib/names'

type Person = PersonNames & { id: string }

export default function WorkHandInProgress({ people, saved, status }: {
    people?: Person[]
    saved: unknown
    status: string
}) {
    const { t, locale } = useLanguage()
    if (!people?.length || !['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION'].includes(status)) return null
    const latest = latestHandIns(saved)
    const count = people.filter(person => status === 'PENDING_CONFIRMATION' || countsAsHandIn(latest.get(person.id))).length
    const number = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-GB')
    return <Card title={t('work_hand_in_progress_title')}>
        <p className="ui-hint" role="status">
            {t('work_hand_in_progress_count').replace('{done}', number.format(count)).replace('{total}', number.format(people.length))}
        </p>
        <ul className="ui-rows">
            {peopleInOrder(people, locale).map(person => {
                const event = latest.get(person.id)
                const submitted = status === 'PENDING_CONFIRMATION' || countsAsHandIn(event)
                return <li key={person.id}><div className="ui-row">
                    <div>
                        <bdi>{personName(person, locale)}</bdi>
                        {submitted && event?.submittedAt && <p className="ui-hint"><SafeDate date={event.submittedAt} locale={locale} showTime /></p>}
                        {submitted && event?.note && <p className="ui-hint"><bdi>{event.note}</bdi></p>}
                    </div>
                    <StatusBadge tone={submitted && !event?.late ? 'good' : 'waiting'}>
                        {t(submitted ? event?.late ? 'work_hand_in_late' : 'work_hand_in_done' : event?.resubmission ? 'work_hand_in_redo' : 'work_hand_in_waiting')}
                    </StatusBadge>
                </div></li>
            })}
        </ul>
    </Card>
}
