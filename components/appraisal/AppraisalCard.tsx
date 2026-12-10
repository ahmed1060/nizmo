'use client'

import { useState } from 'react'
import { Card, Row, Rows, Select, Field } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import type { AppraisalProfile, AppraisalScore } from '@/lib/appraisal'

export default function AppraisalCard({ profile }: { profile: AppraisalProfile }) {
    const { locale, t } = useLanguage()
    const [period, setPeriod] = useState<keyof AppraisalProfile>('month')
    const detail = profile[period]
    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const num = (value: number) => value.toLocaleString(digits)
    const percent = (value: number) => (value / 100).toLocaleString(digits, { style: 'percent' })
    const score = (value: AppraisalScore) => value.percent === null ? t('appraisal_empty') : percent(value.percent)
    const summary = (value: AppraisalScore) => t('appraisal_score_detail')
        .replace('{points}', num(value.points)).replace('{count}', num(value.count)).replace('{max}', num(value.count * 10))

    return <Card title={t('appraisal_performance')}>
        <Field label={t('doc_period')}>{props =>
            <Select {...props} value={period} onChange={e => setPeriod(e.target.value as keyof AppraisalProfile)}
                options={[{ value: 'month', label: t('appraisal_month') }, { value: 'all', label: t('appraisal_all') }]} />
        }</Field>
        <div aria-live="polite">
            <p className="ui-appraisal-overall">{score(detail.overall)}</p>
            {detail.overall.count > 0 && <p>{summary(detail.overall)}</p>}
            <Rows label={t('appraisal_breakdown')}>
                <Row title={t('tasks')} detail={detail.tasks.count > 0 ? summary(detail.tasks) : undefined} end={score(detail.tasks)} />
                <Row title={t('obligations')} detail={detail.obligations.count > 0 ? summary(detail.obligations) : undefined} end={score(detail.obligations)} />
            </Rows>
            {detail.unrated > 0 && <p>{t('appraisal_unrated').replace('{count}', num(detail.unrated))}</p>}
            {detail.recent.length > 0 && <>
                <h3 className="ui-doc-group-title">{t('appraisal_recent')}</h3>
                <Rows label={t('appraisal_recent')}>
                    {detail.recent.map(row => <Row key={row.id} title={<bdi>{row.title}</bdi>}
                        end={t('appraisal_points_only').replace('{points}', num(row.points))} />)}
                </Rows>
            </>}
        </div>
    </Card>
}
