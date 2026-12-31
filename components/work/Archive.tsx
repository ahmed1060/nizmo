'use client'

import { ArchiveIcon, MagnifyingGlassIcon } from '@phosphor-icons/react/ssr'
import { Button, EmptyState, Icon, type PhosphorIcon } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { DUE_WEEK, DUE_WEEK_OR_LATE } from '@/lib/due-week'
import { OVERDUE } from '@/lib/deadline-extension'
import { ARCHIVED_STATUSES, FINISHED, LISTED_STATUSES } from '@/lib/work-archive'
import type { TranslationKey } from '@/lib/translations'

/**
 * The archive of the Tasks and Obligations lists (UI_PLAN.md §4.9; DESIGN.md
 * §5.4), the parts both have alike: the button that shows it and brings the
 * list back, the line under the page's title, the statuses each view filters
 * by, and what an empty one says.
 */

/** The same words, size and place either way: its colour and filled icon say the archive shows. */
export function ArchiveButton({ on, onPress }: { on: boolean; onPress: () => void }) {
    const { t } = useLanguage()
    return (
        <Button className="ui-archive-button" aria-pressed={on} onClick={onPress}>
            <Icon icon={ArchiveIcon} weight={on ? 'fill' : 'regular'} />
            {t('work_archive')}
        </Button>
    )
}

/** The list's line or the archive's, in the room of the longer, so the buttons under it on a phone don't move. */
export function ArchiveSubtitle({ archive, list, archived }: { archive: boolean; list: string; archived: string }) {
    return (
        <span className="ui-archive-lines">
            {[list, archived].map((line, i) => <span key={i} aria-hidden={archive === (i === 1) ? undefined : true}>{line}</span>)}
        </span>
    )
}

/** The status filter's choices in this view; `groups` where the list has task groups. */
export function useStatusOptions(archive: boolean, status: string, { groups = false } = {}) {
    const { t } = useLanguage()
    const named = (statuses: string[]) => statuses.map(s => ({ value: s, label: t(`status_${s.toLowerCase()}` as TranslationKey) }))
    return archive ? [
        { value: '', label: t('all_archived_statuses') },
        ...named(ARCHIVED_STATUSES),
        ...(groups ? [{ value: FINISHED, label: t('archive_finished_groups') }] : []),
    ] : [
        { value: '', label: t('all_statuses') },
        { value: OVERDUE, label: t('ui_overdue') },
        { value: DUE_WEEK, label: t('list_due_week') },
        ...(status === DUE_WEEK_OR_LATE ? [{ value: DUE_WEEK_OR_LATE, label: t('list_due_week_or_late') }] : []),
        ...named(LISTED_STATUSES),
    ]
}

/** Nothing here while the other view has some: a search is told how many, with the way to them; without one, where the rest is. */
export function EmptyView({ archive, icon, searched, inOtherView, onOther }: {
    archive: boolean
    icon: PhosphorIcon
    searched: boolean
    inOtherView: number
    onOther: () => void
}) {
    const { t, locale } = useLanguage()
    if (!searched) return <EmptyState icon={archive ? ArchiveIcon : icon} title={t(archive ? 'archive_empty' : 'archive_list_empty')} detail={archive ? undefined : t('archive_list_empty_detail')} />
    const words = t(archive ? 'archive_search_list' : 'archive_search').replace('{count}', inOtherView.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))
    return (
        <EmptyState icon={icon} title={t(archive ? 'archive_no_results' : 'archive_list_no_results')}
            action={<Button className={archive ? undefined : 'ui-archive-button'} icon={archive ? MagnifyingGlassIcon : ArchiveIcon} onClick={onOther}>{words}</Button>} />
    )
}
