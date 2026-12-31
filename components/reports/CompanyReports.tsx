'use client'

import { useState, type ReactNode } from 'react'
import useSWR from 'swr'
import { ChartBarIcon } from '@phosphor-icons/react/ssr'
import { Button, Dialog, NewDot, Row, Rows, SectionLink, Segmented } from '@/components/ui'
import { useAddressState } from '@/components/filters/useAddressState'
import { useLanguage } from '@/context/LanguageContext'
import { monthOf } from '@/lib/calendar-keys'
import { monthTitle, rangeText } from '@/lib/calendar-text'
import { clientName } from '@/lib/client-list'
import type { Approved, Counted, MonthReport } from '@/lib/company-report-month'
import type { OverdueLine, WeekReport } from '@/lib/company-report-week'
import type { ReportKind } from '@/lib/company-reports'
import { DECISION_LABELS } from '@/lib/decisions'
import { personName } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { KIND_LABEL } from '@/lib/requests/kind-labels'
import { fetcher } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'

type Shown = 'week' | 'month'
const KINDS: Record<Shown, ReportKind> = { week: 'WEEKLY', month: 'MONTHLY' }
const isShown = (raw: string) => raw === 'week' || raw === 'month'

/**
 * Company reports (LATER_CHANGES_PLAN.md §7.73, PR 3 and PR 5; DESIGN.md
 * §5.5): the button on Home, for whoever the reports go to, and the large
 * dialog it opens, with the week's and the month's. Which is open is kept in
 * Home's address, so the browser's Back from a list one of its numbers opened
 * finds it open again. A red dot on the button says a report has gone out that
 * its reader hasn't opened (`unopened`), and one by its name says which.
 */
export default function CompanyReports({ unopened = [] }: { unopened?: ReportKind[] }) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useAddressState<'' | Shown>('report', '', isShown)
    const [unread, setUnread] = useState(unopened)
    /** Opened once it's there to read. One that isn't kept leaves the dot for the next visit. */
    const read = (kind: ReportKind) => {
        if (!unread.includes(kind)) return
        setUnread(was => was.filter(k => k !== kind))
        void fetch('/api/company-reports/opened', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) }).catch(() => {})
    }
    const week = useSWR<{ data: WeekReport }>(open === 'week' ? '/api/company-reports/week' : null, fetcher, { onSuccess: () => read('WEEKLY') })
    const month = useSWR<{ data: MonthReport }>(open === 'month' ? '/api/company-reports/month' : null, fetcher, { onSuccess: () => read('MONTHLY') })
    const { error, isValidating, mutate } = open === 'month' ? month : week
    const [weekly, monthly] = [open === 'week' && week.data?.data, open === 'month' && month.data?.data]
    const dot = (shown: Shown) => unread.includes(KINDS[shown]) ? t('company_reports_new') : undefined
    // On the one not opened yet; the week's where neither is, or both.
    const opensOn: Shown = dot('month') && !dot('week') ? 'month' : 'week'
    const period = weekly ? rangeText(weekly.period.from, weekly.period.to, locale, { from: '{date}', until: '{date}' })
        : monthly ? monthTitle(monthOf(monthly.period.from), locale) : null
    return (
        <>
            <Button icon={ChartBarIcon} onClick={() => setOpen(opensOn)}>
                {t('company_reports')}{unread.length > 0 && <NewDot label={t('company_reports_new')} />}
            </Button>
            <Dialog open={open !== ''} onClose={() => setOpen('')} closable className="ui-reports-dialog"
                title={<>{t('company_reports')}{period && <span className="ui-reports-period">{period}</span>}</>}>
                <div className="ui-reports-pick">
                    <Segmented<Shown> value={open || 'week'} onChange={setOpen} label={t('company_reports')} options={[
                        { value: 'week', label: t('company_reports_week'), dot: dot('week') },
                        { value: 'month', label: t('company_reports_month'), dot: dot('month') },
                    ]} />
                </div>
                {weekly ? <Week report={weekly} />
                    : monthly ? <Month report={monthly} />
                    : error
                        ? <p role="status">{t('company_reports_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
                        : <p role="status">{t('loading')}</p>}
            </Dialog>
        </>
    )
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

/** The reports' numbers and small lines, in the page's language. */
function useReportWords() {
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
    return { t, locale, num, money, percent, days, waited, late, line, count }
}

/** The week's: what waits for its reader on one side; what's late, client records and the top three on the other. */
export function Week({ report }: { report: WeekReport }) {
    const { t, locale, num, money, days, waited, late, line, count } = useReportWords()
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
        top && top.people.length > 0 && <Top key="top" title={t('company_reports_top')} top={top} />,
    ].filter(Boolean)
    return (
        <div className="ui-reports">
            {start && <div>{start}</div>}
            {end.length > 0 && <div>{end}</div>}
        </div>
    )
}

/** A report's top three, each with their share of the points. */
function Top({ title, top }: { title: string; top: NonNullable<WeekReport['top']> }) {
    const { t, locale, num, percent } = useReportWords()
    return (
        <Part title={title} action={top.href && <SectionLink href={top.href}>{t('view_all')}</SectionLink>}>
            <Rows label={title}>
                {top.people.map((person, i) => (
                    <Row key={person.id} href={person.href ?? undefined} end={<strong>{percent(person.points, person.count * 10)}</strong>}
                        title={<span className="ui-appraisal-ranked">
                            <span className="ui-appraisal-rank" aria-label={t('appraisal_rank').replace('{rank}', num(i + 1))}>{num(i + 1)}</span>
                            {personName(person.name, locale)}
                        </span>} />
                ))}
            </Rows>
        </Part>
    )
}

/** The month's: what was completed and what was approved on one side; client records, the top three and what waits now on the other. */
export function Month({ report }: { report: MonthReport }) {
    const { t, num, money, percent, late, waited, line, count } = useReportWords()
    const { work, expenses, records, top, waiting } = report
    const before = (value: string | null) => value === null ? null : t('company_reports_before').replace('{value}', value)
    const counted = (title: string, of: Counted) => <Row href={of.href} title={title} detail={line(before(of.before === null ? null : num(of.before)))} end={count(of.count)} />
    const approved = (title: string, of: Approved) => (
        <Row href={of.href} title={title} detail={line(of.total ? money(of.total) : null, before(of.totalBefore === null ? null : money(of.totalBefore)))} end={count(of.count)} />
    )
    const onTime = work?.onTime
    const start = [
        work && (
            <Part key="work" title={t('company_reports_month_work')}>
                <Rows label={t('company_reports_month_work')}>
                    {work.tasks && counted(t('company_reports_tasks_completed'), work.tasks)}
                    {work.tasksToRate && <Row href={work.tasksToRate.href} title={t('company_reports_tasks_to_rate')} end={count(work.tasksToRate.count)} />}
                    {work.obligations && counted(t('company_reports_obligations_completed'), work.obligations)}
                    {work.obligationsToRate && <Row href={work.obligationsToRate.href} title={t('company_reports_obligations_to_rate')} end={count(work.obligationsToRate.count)} />}
                    {onTime && <Row title={t('company_reports_on_time')} end={<strong>{percent(onTime.done, onTime.of)}</strong>}
                        detail={line(t('company_reports_on_time_of').replace('{done}', num(onTime.done)).replace('{of}', num(onTime.of)), before(onTime.before && percent(onTime.before.done, onTime.before.of)))} />}
                    {work.lateTasks && <Row href={work.lateTasks.href} title={t('company_reports_tasks_still_late')} detail={line(late(work.lateTasks))} end={count(work.lateTasks.count)} />}
                    {work.lateObligations && <Row href={work.lateObligations.href} title={t('company_reports_obligations_still_late')} detail={line(late(work.lateObligations))} end={count(work.lateObligations.count)} />}
                </Rows>
            </Part>
        ),
        expenses && (
            <Part key="expenses" title={t('company_reports_approved')}>
                <Rows label={t('company_reports_approved')}>
                    {expenses.staff && approved(t('home_employee_expenses'), expenses.staff)}
                    {expenses.clients && approved(t('client_expenses_title'), expenses.clients)}
                </Rows>
            </Part>
        ),
    ].filter(Boolean)
    const end = [
        records && (
            <Part key="records" title={t('home_client_records')}>
                <Rows label={t('home_client_records')}>
                    <Row href={records.href} title={t('company_reports_records_lapsed')} detail={line(waited(records))} end={count(records.count)} />
                </Rows>
            </Part>
        ),
        top && top.people.length > 0 && <Top key="top" title={t('company_reports_month_top')} top={top} />,
        waiting !== null && (
            <Part key="now" title={t('company_reports_now')}>
                <Rows label={t('company_reports_now')}>
                    {waiting === 0
                        ? <Row title={t('home_needs_decision_none')} />
                        : <Row href="/dashboard?report=week" title={t('company_reports_waiting')} detail={t('company_reports_waiting_where')} end={count(waiting)} />}
                </Rows>
            </Part>
        ),
    ].filter(Boolean)
    return (
        <div className="ui-reports">
            {start.length > 0 && <div>{start}</div>}
            {end.length > 0 && <div>{end}</div>}
        </div>
    )
}
