'use client'

import { useId, type ReactNode } from 'react'
import Link from 'next/link'
import { Button, Row, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import type { TranslationKey } from '@/lib/translations'
import { nameIn } from '@/lib/names'
import { requestsWaiting, type SomeWaits, type WaitingRequest } from '@/lib/payroll-waits'
import { countOf } from '@/lib/plural'
import type { RequestKind } from '@/lib/requests/kinds'

/**
 * What Payroll's Approve shows while anything of the month waits for a
 * decision (LATER_CHANGES_PLAN.md §7.85; ATTENDANCE_PLAN.md §6.9, §12.1, PR 276;
 * DESIGN.md §5.5, Dialog): approving decides nothing by itself, so each kind
 * is listed, opening where it's decided: the days to settle by name, then
 * lateness and absence nobody reviewed, suspended days, requests and expenses
 * by how many. With nothing waiting, the scans no employee has are said as a
 * warning, which stops nothing.
 */

export type DayToSettle = {
    userId: string; name: string
    /** In Arabic, or none: named in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m). */
    nameAr?: string | null
    date: string; status: 'INCOMPLETE' | 'TO_CONFIRM'
    /** The scans, as the day's wall time written as UTC, as attendance keeps them. */
    firstIn: string | null; lastOut: string | null
}
/** As the server has it; one still on the code before it has only the days, and some of the requests. */
export type ToSettle = SomeWaits & {
    /** How many days wait in all, and of each kind; `days` lists the first of them. */
    count: number
    byStatus: Record<DayToSettle['status'], number>
    days: DayToSettle[]
    taskCheckIns?: import("@/lib/services/attendance-payroll").TaskCheckInToSettle[]
    requests: NonNullable<SomeWaits['requests']>
}
/** Whose suspended days nobody has said are deducted or paid (LATER_CHANGES_PLAN.md §7.71). */
export type Undecided = { userId: string; name: string; nameAr?: string | null; undecidedDays: number }

const exceptions = (year: number, month: number, kind: string, day?: number) =>
    `/dashboard/attendance?tab=exceptions&year=${year}&month=${month}${day ? `&day=${day}` : ''}&kind=${kind}`
/** A day's own, by its date: a payroll month can begin in the calendar month before. */
const exceptionsOn = (date: string, kind: string) => exceptions(Number(date.slice(0, 4)), Number(date.slice(5, 7)), kind, Number(date.slice(8, 10)))
const kindOf = (d: DayToSettle) => (d.status === 'TO_CONFIRM' ? 'departure' : 'incomplete')
const WAITS_ON: Record<DayToSettle['status'], TranslationKey> = { INCOMPLETE: 'exc_tab_incomplete', TO_CONFIRM: 'exc_tab_departure' }

function useWords() {
    const { t, locale } = useLanguage()
    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const num = (n: number) => n.toLocaleString(digits)
    return {
        t, num, locale,
        date: (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(digits, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
        monthName: (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(digits, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
        clock: (at: string) => at.slice(11, 16).replace(/\d/g, c => num(Number(c))),
    }
}

/** One kind of what waits, under its heading. */
function Waiting({ title, note, after, children }: { title: string; note?: string; after?: ReactNode; children: ReactNode }) {
    const id = useId()
    return (
        <section aria-labelledby={id}>
            <h3 id={id} className="ui-subsection-title">{title}</h3>
            {note && <p>{note}</p>}
            <ul className="ui-rows" aria-labelledby={id}>{children}</ul>
            {after}
        </section>
    )
}

function DaysToSettle({ settle, year, month }: { settle: ToSettle; year: number; month: number }) {
    const { t, num, date, clock, locale } = useWords()
    // What's left over past the list, of each kind, opening its own (review on PR 276).
    const more = (['INCOMPLETE', 'TO_CONFIRM'] as const)
        .map(status => ({ status, n: settle.byStatus[status] - settle.days.filter(d => d.status === status).length }))
        .filter(m => m.n > 0)
    const scans = (d: DayToSettle) => [d.firstIn, d.lastOut].filter((at): at is string => !!at).map(clock).join('–')
    return (
        <Waiting title={t('payroll_waits_days')} after={more.map(m => (
            <p key={m.status}>
                <Link className="ui-item-link" href={exceptions(year, month, m.status === 'TO_CONFIRM' ? 'departure' : 'incomplete')} prefetch={false}>
                    {t('payroll_settle_more').replace('{n}', num(m.n)).replace('{kind}', t(WAITS_ON[m.status]))}
                </Link>
            </p>
        ))}>
            {settle.days.map(d => (
                <Row key={`${d.userId}:${d.date}`} href={exceptionsOn(d.date, kindOf(d))}
                    title={nameIn(locale, { en: d.name, ar: d.nameAr })} detail={date(d.date)}
                    note={scans(d) ? <>{t('exc_punched')}: <bdi>{scans(d)}</bdi></> : null}
                    end={<StatusBadge tone="waiting">{t(WAITS_ON[d.status])}</StatusBadge>} />
            ))}
            {settle.taskCheckIns?.map(d => (
                <Row key={`task:${d.userId}:${d.date}:${d.taskId}`} href={`/dashboard/tasks/${encodeURIComponent(d.taskId)}`}
                    title={nameIn(locale, { en: d.name, ar: d.nameAr })} detail={date(d.date)} note={d.taskTitle}
                    end={<StatusBadge tone="waiting">{t('payroll_settle_task_check_in')}</StatusBadge>} />
            ))}
        </Waiting>
    )
}

const REQUESTS: { key: WaitingRequest; label: TranslationKey; kind: RequestKind }[] = [
    { key: 'overtime', label: 'payroll_undecided_overtime', kind: 'overtime' },
    { key: 'leave', label: 'payroll_undecided_leave', kind: 'dayOff' },
    { key: 'permissions', label: 'payroll_undecided_permissions', kind: 'permission' },
    { key: 'missions', label: 'payroll_undecided_missions', kind: 'mission' },
    { key: 'missing', label: 'payroll_undecided_missing', kind: 'missingPunch' },
    { key: 'checkIns', label: 'payroll_undecided_check_ins', kind: 'flagged' },
    { key: 'phones', label: 'payroll_undecided_phones', kind: 'phone' },
    { key: 'advances', label: 'payroll_undecided_advances', kind: 'salaryAdvance' },
]

export function WaitingDecisions({ settle, suspended, year, month, onDecide }: {
    settle: ToSettle | null
    suspended: Undecided[]
    year: number
    month: number
    /** Opens what decides someone's suspended days; none for whoever can't. */
    onDecide?: (person: Undecided) => void
}) {
    const { t, num, locale, monthName } = useWords()
    const named = (x: { name: string; nameAr?: string | null }) => nameIn(locale, { en: x.name, ar: x.nameAr })
    const many = (n: number) => <span className="ui-num">{num(n)}</span>
    const unreviewed = (settle?.unreviewed ?? []).filter(m => m.lateEarly + m.absent > 0)
    const nizmo = settle?.nizmoCheckIns ?? 0
    return (
        <>
            <p>{t('payroll_waits_msg').replace('{period}', monthName(year, month))}</p>
            {settle && settle.count > 0 && <DaysToSettle settle={settle} year={year} month={month} />}
            {unreviewed.length > 0 && (
                <Waiting title={t('payroll_waits_unreviewed')}>
                    {unreviewed.flatMap(m => {
                        // Exceptions are by calendar month: said where the payroll month touches two.
                        const detail = unreviewed.length > 1 ? monthName(m.year, m.month) : undefined
                        const row = (kind: 'lateEarly' | 'absent', label: TranslationKey) => m[kind] > 0
                            ? [<Row key={`${m.year}-${m.month}:${kind}`} href={exceptions(m.year, m.month, kind)} title={t(label)} detail={detail} end={many(m[kind])} />] : []
                        return [...row('lateEarly', 'exc_tab_late'), ...row('absent', 'exc_tab_absent')]
                    })}
                </Waiting>
            )}
            {suspended.length > 0 && (
                <Waiting title={t('payroll_waits_suspended')}>
                    {suspended.map(p => (
                        <Row key={p.userId} title={named(p)} detail={t('payroll_waits_suspended_days').replace('{days}', countOf(t, locale, p.undecidedDays, 'days'))}
                            end={onDecide && <Button size="sm" aria-label={t('suspended_days_decide_for').replace('{name}', named(p))} onClick={() => onDecide(p)}>{t('suspended_days_decide')}</Button>} />
                    ))}
                </Waiting>
            )}
            {(requestsWaiting(settle?.requests) > 0 || nizmo > 0) && (
                <Waiting title={t('payroll_undecided_title')}>
                    {REQUESTS.filter(r => (settle?.requests[r.key] ?? 0) > 0).map(r => (
                        <Row key={r.key} href={`/dashboard/requests?tab=review&kind=${r.kind}&show=waiting`} title={t(r.label)} end={many(settle!.requests[r.key]!)} />
                    ))}
                    {/* Nizmo's team reviews these, so there's nothing here for the company to open. */}
                    {nizmo > 0 && <Row title={t('payroll_undecided_check_ins')} detail={t('payroll_undecided_check_ins_nizmo')} end={many(nizmo)} />}
                </Waiting>
            )}
            {(settle?.expenses ?? 0) > 0 && (
                <Waiting title={t('payroll_waits_expenses')}>
                    <Row href="/dashboard/costs?tab=expenses&status=WAITING" title={t('payroll_waits_expenses_row')} end={many(settle!.expenses!)} />
                </Waiting>
            )}
        </>
    )
}

/** What an approval only warns of, once nothing waits: the scans no employee has. */
export function ApproveWarnings({ settle }: { settle: ToSettle | null }) {
    const { t, num } = useWords()
    if (!settle?.unmatched) return null
    return (
        <Waiting title={t('payroll_warns_title')} note={t('payroll_warns_msg')}>
            <Row href="/dashboard/attendance?tab=numbers" title={t('exc_tile_unmatched')} detail={t('payroll_warns_unmatched')} end={<span className="ui-num">{num(settle.unmatched)}</span>} />
        </Waiting>
    )
}
