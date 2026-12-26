'use client'

import useSWR from 'swr'
import { Button, Card, Row, Rows, StatusBadge } from '@/components/ui'
import { useAddressState } from '@/components/filters/useAddressState'
import { useLanguage } from '@/context/LanguageContext'
import type { AppraisalDetail, AppraisalScore } from '@/lib/appraisal'
import { isPeriod, OPENING_PERIOD } from '@/lib/appraisal-period'
import { countOf } from '@/lib/plural'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import PeriodPicker from './PeriodPicker'

/**
 * An employee's performance, as the approved mockup draws it (LATER_CHANGES_PLAN.md §7.38):
 * the overall score large, then tasks and obligations, each with its bar, the
 * work not rated yet on its own tile, what the score means, and the latest work.
 *
 * All of it over the period picked beside its title (§7.72), kept in the
 * page's address, so a link from Home or the Employees list opens it on
 * theirs. The last period's stays, dimmed, until the next one's in.
 */
export default function AppraisalCard({ userId }: { userId: string }) {
    const { locale, t } = useLanguage()
    const [period, setPeriod] = useAddressState<string>('period', OPENING_PERIOD, isPeriod)
    const url = `/api/users/${encodeURIComponent(userId)}/appraisal?period=${encodeURIComponent(period)}`
    const { data: scoped, error, isValidating, mutate } = useSWR(scopedKey(url, userId), scopedFetcher, { keepPreviousData: true })
    const detail: AppraisalDetail | null = forScope(scoped, userId)?.data?.appraisal ?? null
    const failed = loadFailed(scoped, error, url)
    // Nothing until it's in, and nothing at all where it's off or not the viewer's to see.
    if (!detail && !failed) return null

    const picker = <PeriodPicker value={period} onChange={setPeriod} />
    if (!detail || failed) return (
        <Card title={t('appraisal_performance')} actions={picker}>
            <p className="ui-card-note" role="status">{t('appraisal_load_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
        </Card>
    )

    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const num = (value: number) => value.toLocaleString(digits)
    const percent = (value: number) => (value / 100).toLocaleString(digits, { style: 'percent' })
    const score = (value: AppraisalScore) => value.percent === null ? t('appraisal_empty') : percent(value.percent)
    const summary = (value: AppraisalScore) => t('appraisal_score_detail')
        .replace('{points}', countOf(t, locale, value.points, 'points')).replace('{count}', num(value.count)).replace('{max}', num(value.count * 10))
    const unrated = (count: number) => count > 0
        ? <StatusBadge tone="waiting">{t('appraisal_unrated').replace('{count}', num(count))}</StatusBadge>
        : null

    const tile = (label: string, value: AppraisalScore, main: boolean, waiting: number) => (
        <div className={main ? 'ui-appraisal-tile ui-appraisal-tile-main' : 'ui-appraisal-tile'}>
            <span className="ui-appraisal-tile-label">{label}</span>
            <span className={value.percent === null ? 'ui-appraisal-tile-value ui-appraisal-tile-empty' : 'ui-appraisal-tile-value'}>{score(value)}</span>
            {value.percent !== null && <meter value={value.percent} min={0} max={100} aria-label={label} />}
            {value.count > 0 && <span className="ui-hint">{summary(value)}</span>}
            {/* Excluded from rating (§7.57): out of the score and its count, said under the overall one. */}
            {main && detail.excluded > 0 && <span className="ui-hint">{t('appraisal_excluded').replace('{count}', num(detail.excluded))}</span>}
            {unrated(waiting)}
        </div>
    )

    return <Card title={t('appraisal_performance')} actions={picker}>
        <div aria-live="polite" aria-busy={scoped?.url !== url} className="ui-appraisal">
            <div className="ui-appraisal-tiles" role="group" aria-label={t('appraisal_breakdown')}>
                {tile(t('appraisal_overall'), detail.overall, true, 0)}
                {tile(t('tasks'), detail.tasks, false, detail.unratedTasks)}
                {tile(t('obligations'), detail.obligations, false, detail.unratedObligations)}
            </div>
            <p className="ui-hint">{t('appraisal_explain')}</p>
            {detail.recent.length > 0 && <>
                <h3 className="ui-doc-group-title">{t('appraisal_recent')}</h3>
                <Rows label={t('appraisal_recent')}>
                    {detail.recent.map(row => <Row key={row.id} title={<bdi>{row.title}</bdi>}
                        end={row.excluded
                            ? <StatusBadge tone="neutral">{t('rating_excluded_badge')}</StatusBadge>
                            : row.points === null
                            ? <StatusBadge tone="waiting">{t('appraisal_not_rated')}</StatusBadge>
                            : <strong>{t('appraisal_out_of_ten').replace('{score}', num(row.points)).replace('{max}', num(10))}</strong>} />)}
                </Rows>
            </>}
        </div>
    </Card>
}
