'use client'

import { CaretDownIcon, LinkSimpleIcon, UserIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import SafeDate from '@/components/SafeDate'
import { ButtonLink, Icon, ListCard, StatusBadge, taskStatusTone } from '@/components/ui'
import { personName } from '@/lib/names'
import type { NestedTaskListGroup } from '@/lib/nested-task-list'
import { countOf } from '@/lib/plural'
import { isApproved } from '@/lib/rating'
import type { TranslationKey } from '@/lib/translations'

export default function NestedTaskListCard({ group, hrefId }: { group: NestedTaskListGroup; hrefId: string }) {
    const { t, locale } = useLanguage()
    const { original, members } = group
    const language = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const approved = members.filter(task => isApproved(task.status)).length
    return <ListCard
        className="ui-nested-list-card"
        title={<>
            <span className="ui-nested-list-label"><Icon icon={LinkSimpleIcon} size={16} />{t('nested_task_label')}</span>
            {original && <bdi>{original.title}</bdi>}
        </>}
        status={original && <StatusBadge tone={original.finishedAt ? 'good' : 'progress'}>
            {t(original.finishedAt ? 'nested_finished' : 'status_in_progress')}
        </StatusBadge>}
        note={<>
            {original && <dl className="ui-nested-list-dates">
                <dt>{t('nested_first_created')}</dt>
                <dd><SafeDate date={original.createdAt} locale={locale} format="short" /></dd>
                {original.finishedAt && <>
                    <dt>{t('nested_finished_at')}</dt>
                    <dd><SafeDate date={original.finishedAt} locale={locale} format="short" /></dd>
                </>}
            </dl>}
            <details className="ui-nested-list-disclosure">
                <summary>
                    <span>{countOf(t, locale, members.length, 'tasks')}{locale === 'ar' ? '، ' : ', '}{t('nested_approved_count').replace('{count}', approved.toLocaleString(language))}</span>
                    <Icon icon={CaretDownIcon} size={16} />
                </summary>
                <ul className="ui-nested-list-members">
                    {members.map(member => (
                        <li key={member.id}>
                            <div className="ui-list-card-top">
                                <span className="ui-item-title">
                                    <bdi>{member.title}</bdi>
                                    {member.id === original?.id && <small>{t('nested_original_task')}</small>}
                                </span>
                                <StatusBadge tone={taskStatusTone(member.status)}>{t(`status_${member.status.toLowerCase()}` as TranslationKey)}</StatusBadge>
                            </div>
                            <div className="ui-item-detail">
                                <Icon icon={UserIcon} size={16} />
                                <span>{t('assignees_label')}: <bdi>{member.assignees.length
                                    ? new Intl.ListFormat(language).format(member.assignees.map(person => personName(person, locale)))
                                    : t('no_assignee')}</bdi></span>
                            </div>
                        </li>
                    ))}
                </ul>
            </details>
        </>}
        foot={<span className="ui-row-actions"><ButtonLink href={`/dashboard/tasks/${hrefId}`} prefetch={false} size="sm">{t('nested_view_task')}</ButtonLink></span>}
    />
}
