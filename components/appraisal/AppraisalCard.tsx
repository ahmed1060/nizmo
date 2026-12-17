'use client'

import { useState } from 'react'
import { Card, Choice, Row, Rows, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import type { AppraisalProfile, AppraisalScore } from '@/lib/appraisal'
import { countOf } from '@/lib/plural'

/**
 * An employee's performance, as the approved mockup draws it (LATER_CHANGES_PLAN.md §7.38):
 * the overall score large, then tasks and obligations, each with its bar, the
 * work not rated yet on its own tile, what the score means, and the latest work.
 */
export default function AppraisalCard({ profile }: { profile: AppraisalProfile }) {
    const { locale, t } = useLanguage()
    const [period, setPeriod] = useState<keyof AppraisalProfile>('month')
    const detail = profile[period]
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

    return <Card title={t('appraisal_performance')}>
        <Choice legend={t('doc_period')} name="appraisal-period" value={period} onChange={setPeriod}
            options={[{ value: 'month', label: t('appraisal_month') }, { value: 'all', label: t('appraisal_all') }]} />
        <div aria-live="polite" className="ui-appraisal">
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
                            ? <StatusBadge tone="neutral">{t('rating_excluded_badge')} · {num(0)} {t('rating_excluded_of')}</StatusBadge>
                            : row.points === null
                            ? <StatusBadge tone="waiting">{t('appraisal_not_rated')}</StatusBadge>
                            : <strong>{t('appraisal_out_of_ten').replace('{score}', num(row.points)).replace('{max}', num(10))}</strong>} />)}
                </Rows>
            </>}
        </div>
    </Card>
}
