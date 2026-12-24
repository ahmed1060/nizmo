'use client'

import { useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { ChartBarIcon } from '@phosphor-icons/react/ssr'
import { Button, Dialog, Row, Rows, SectionLink } from '@/components/ui'
import { useAddressState } from '@/components/filters/useAddressState'
import { useLanguage } from '@/context/LanguageContext'
import { rangeText } from '@/lib/calendar-text'
import { clientName } from '@/lib/client-list'
import type { OverdueLine, WeekReport } from '@/lib/company-report-week'
import { DECISION_LABELS } from '@/lib/decisions'
import { personName } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { KIND_LABEL } from '@/lib/requests/kind-labels'
import { fetcher } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'

/**
 * Company reports (LATER_CHANGES_PLAN.md §7.73, PR 3; DESIGN.md §5.5): the
 * button on Home, for whoever the report goes to, and the large dialog it
 * opens. That it's open is kept in Home's address, so the browser's Back from
 * a list one of its numbers opened finds it open again. A red dot on it says a
 * report has gone out that its reader hasn't opened, until they do.
 */
export default function CompanyReports({ isNew = false }: { isNew?: boolean }) {
    const { t } = useLanguage()
    const [open, setOpen] = useAddressState<'' | 'week'>('report', '', raw => raw === 'week')
    const [unread, setUnread] = useState(isNew)
    const { data, error, isValidating, mutate } = useSWR<{ data: WeekReport }>(open ? '/api/company-reports/week' : null, fetcher, {
        // Opened once it's there to read. One that isn't kept leaves the dot for the next visit.
        onSuccess: () => {
            if (!unread) return
            setUnread(false)
            void fetch('/api/company-reports/opened', { method: 'POST' }).catch(() => {})
        },
    })
    const report = data?.data
    return (
        <>
            <Button icon={ChartBarIcon} onClick={() => setOpen('week')}>
                {t('company_reports')}{unread && <span className="ui-reports-new"><span className="ui-visually-hidden">{t('company_reports_new')}</span></span>}
            </Button>
            <Dialog open={open !== ''} onClose={() => setOpen('')} closable className="ui-reports-dialog"
                title={<>{t('company_reports')}{report && <span className="ui-reports-period"><Period {...report.period} /></span>}</>}>
                {report ? <Week report={report} />
                    : error
                        ? <p role="status">{t('company_reports_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
                        : <p role="status">{t('loading')}</p>}
            </Dialog>
        </>
    )
}

function Period({ from, to }: { from: string; to: string }) {
    const { locale } = useLanguage()
    return rangeText(from, to, locale, { from: '{date}', until: '{date}' })
}

/** A part of the report under its heading, a step below the dialog's own. */
function Part({ title, beside, action, children }: { title: string; beside?: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section className="ui-section">
            <div className="ui-section-head">
                <h3 className="ui-section-title">{title}{beside && <span className="ui-reports-beside">{beside}</span>}</h3>
                {action}
            </div>
            {children}
        </section>
    )
}

/** The week's: what waits for its reader on one side; what's late, client records and the top three on the other. */
export function Week({ report }: { report: WeekReport }) {
    const { t, locale } = useLanguage()
    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const num = (n: number) => n.toLocaleString(digits)
    const money = (n: number) => `${n.toLocaleString(digits, { maximumFractionDigits: 2 })} ${t('egp')}`
    const percent = (part: number, whole: number) => new Intl.NumberFormat(digits, { style: 'percent' }).format(whole > 0 ? part / whole : 0)
    const days = (n: number) => countOf(t, locale, n, 'days_since')
    /** How long the oldest is, in one of three ways to say it: of several, of the only one, or since today. */
    const age = ({ count, oldestDays }: Pick<OverdueLine, 'count' | 'oldestDays'>, words: { several: TranslationKey; one: TranslationKey; today: TranslationKey }) =>
        oldestDays === null ? null : oldestDays === 0 ? t(words.today) : t(count > 1 ? words.several : words.one).replace('{days}', days(oldestDays))
    const waited = (of: Pick<OverdueLine, 'count' | 'oldestDays'>) =>
        age(of, { several: 'company_reports_oldest', one: 'company_reports_since', today: of.count > 1 ? 'company_reports_oldest_today' : 'company_reports_since_today' })
    const late = (of: OverdueLine) =>
        age(of, { several: 'company_reports_oldest_late', one: 'company_reports_late', today: 'company_reports_late_today' })
    /** The small line under a number, its parts in one sentence. */
    const line = (...parts: (string | null)[]) => {
        const words = parts.filter(Boolean).join(t('list_separator'))
        return words.charAt(0).toUpperCase() + words.slice(1)
    }
    const count = (n: number) => <strong>{num(n)}</strong>

    const { decisions, overdue, records, top } = report
    const isLate = overdue && (overdue.tasks || overdue.obligations)
    const start = decisions && (
        <Part title={t('home_needs_decision')}>
            <Rows label={t('home_needs_decision')}>
                {decisions.length === 0 && <Row title={t('home_needs_decision_none')} />}
                {decisions.map(queue => (
                    <Row key={queue.key} href={queue.href} title={t(DECISION_LABELS[queue.key])} end={count(queue.count)}
                        detail={line(
                            queue.total ? money(queue.total) : null,
                            // The two kinds there are most of: the list has the rest.
                            ...(queue.kinds ?? []).slice(0, 2).map(k => `${t(KIND_LABEL[k.kind])}: ${num(k.count)}`),
                            waited(queue),
                        )} />
                ))}
            </Rows>
        </Part>
    )
    const end = [
        overdue && (
            <Part key="overdue" title={t('home_overdue_work')} beside={isLate ? t('company_reports_people').replace('{count}', num(overdue.people)) : undefined}>
                <Rows label={t('home_overdue_work')}>
                    {!isLate && <Row title={t('home_overdue_none')} />}
                    {overdue.tasks && <Row href={overdue.tasks.href} title={t('overdue_tasks')} detail={line(late(overdue.tasks))} end={count(overdue.tasks.count)} />}
                    {overdue.obligations && <Row href={overdue.obligations.href} title={t('home_overdue_obligations')} detail={line(late(overdue.obligations))} end={count(overdue.obligations.count)} />}
                </Rows>
            </Part>
        ),
        records && (records.soon.count > 0 || records.expired.count > 0) && (
            <Part key="records" title={t('home_client_records')}>
                <Rows label={t('home_client_records')}>
                    {records.soon.count > 0 && <Row href={records.soon.href} title={t('company_reports_records_soon')} end={count(records.soon.count)}
                        note={records.soon.next.map(r => t(r.days === 0 ? 'company_reports_record_today' : 'company_reports_record_in')
                            .replace('{days}', days(r.days)).replace('{section}', () => r.section).replace('{client}', () => clientName(r.client, locale)))} />}
                    {records.expired.count > 0 && <Row href={records.expired.href} title={t('company_reports_records_expired')} detail={line(waited(records.expired))} end={count(records.expired.count)} />}
                </Rows>
            </Part>
        ),
        top && top.people.length > 0 && (
            <Part key="top" title={t('company_reports_top')} action={top.href && <SectionLink href={top.href}>{t('view_all')}</SectionLink>}>
                <Rows label={t('company_reports_top')}>
                    {top.people.map((person, i) => (
                        <Row key={person.id} href={person.href ?? undefined} end={<strong>{percent(person.points, person.count * 10)}</strong>}
                            title={<span className="ui-appraisal-ranked">
                                <span className="ui-appraisal-rank" aria-label={t('appraisal_rank').replace('{rank}', num(i + 1))}>{num(i + 1)}</span>
                                {personName(person.name, locale)}
                            </span>} />
                    ))}
                </Rows>
            </Part>
        ),
    ].filter(Boolean)
    return (
        <div className="ui-reports">
            {start && <div>{start}</div>}
            {end.length > 0 && <div>{end}</div>}
        </div>
    )
}
