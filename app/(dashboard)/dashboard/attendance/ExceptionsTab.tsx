'use client'

import { useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import useSWR from 'swr'
import { CalendarBlankIcon, CheckCircleIcon, ClockIcon, CoinsIcon, HourglassIcon, InfoIcon, UserIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, DataList, Details, Dialog, DialogActions, EmptyState, Field, ItemTitle, ListCard, PeriodBar, Section, Select, StatusBadge, Tabs, TextArea, TotalTiles, type Column, type Tile } from '@/components/ui'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { useCan } from '@/lib/useCan'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import type { TranslationKey } from '@/lib/translations'
import { ActionStarts, useBusyAction } from '@/lib/useBusyAction'
import { useLive, useWantedChannels } from '@/components/LiveUpdates'
import { useArrivalsIn } from '@/components/useArrivals'
import { useAddressState } from '@/components/filters/useAddressState'
import OvertimePartDialog from '@/components/OvertimePartDialog'
import AddPunchDialog from './AddPunchDialog'
import AbsenceLeaveDialog, { type LeaveChoice, type LeaveOffer } from './AbsenceLeaveDialog'
import { personChoices, type Person } from './people'
import { nameIn } from '@/lib/names'
import { checkoutDate } from '@/lib/attendance/checkout-date'
import { DAY_OFF_TYPE_LABEL } from '@/lib/day-off-types'
import { send, json } from './send'
import { lastDayOf, pad, useDayInAddress, useFigures, useMonthInAddress } from './period'

/**
 * Daily exceptions (ATTENDANCE_PLAN.md §13.1): only what needs a decision,
 * with a count per kind, for the people the viewer sees. Lateness and early
 * leave that count, and absences, are excused (not charged, with a reason)
 * or accepted (the charge stands), and an absence can be turned into leave
 * (AbsenceLeaveDialog.tsx); a missing punch is added, or its day
 * marked absent or accepted as it is, each with a reason (§6.9, PR 275); a
 * departure to confirm has its departure added or its early leave accepted
 * or excused (§6.9, PR 274); overtime is approved, whole or in part, or
 * rejected. What waits on the Requests page and the Employee numbers and
 * Face tabs is counted, and opens there. Every decision is
 * audited and can be undone.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, Attendance part 5, PR 151):
 * the month the other tabs are about, and a day of it, under the page header
 * (DESIGN.md §5.3), up to yesterday, the last day that's over, and whose,
 * as on Days; what waits elsewhere as tiles that open it; the kinds as the
 * building blocks' tabs, kept in the address; each kind as a list (§5.4);
 * and excusing, or turning overtime down, in the building blocks' dialog.
 */

type RuleOutcome = { minutes: number; days: number; occurrence: number; note: string | null }
type Row = {
    id: string; userId: string; name: string; nameAr?: string | null; teamLeaderId: string | null; date: string; status: string
    firstIn: string | null; lastOut: string | null; lateMinutes: number; earlyLeaveMinutes: number; overtimeMinutes: number
    deductionMinor: number | null; breakdown: { lateness: RuleOutcome; earlyLeave: RuleOutcome; absenceDays: number }
    expectedStartMinutes: number | null; expectedEndMinutes: number | null
    /** An absence the viewer may turn into leave: what it takes. */
    leave?: LeaveOffer | null
}
type Decided = { id: string; userId: string; name: string; nameAr?: string | null; teamLeaderId: string | null; date: string; subject: Subject; outcome: 'EXCUSED' | 'ACCEPTED'; reason: string | null; leave?: RecordedLeave | null }
/** Leave an absence was turned into; without its type and days for whoever doesn't see their leave. */
type RecordedLeave = { type?: string; days?: number; from?: 'CREDIT' | 'SALARY' }
type Subject = 'LATENESS' | 'EARLY_LEAVE' | 'ABSENCE' | 'INCOMPLETE'
type Outcome = 'EXCUSED' | 'ACCEPTED'
// A day with one scan (decision 22, PR 275) is a decision on the day: accepted, it is marked
// absent, charged as an absence; excused, it is accepted as it is, charged nothing.
const outcomeWord = (subject: Subject, outcome: Outcome): TranslationKey =>
    subject === 'INCOMPLETE' ? (outcome === 'ACCEPTED' ? 'exc_marked_absent' : 'exc_accepted_as_is')
        : outcome === 'EXCUSED' ? 'exc_outcome_excused' : 'exc_outcome_accepted'
const decisionWord = (subject: Subject, outcome: Outcome): TranslationKey =>
    subject === 'INCOMPLETE' ? outcomeWord(subject, outcome) : outcome === 'EXCUSED' ? 'exc_excused' : 'exc_accepted'
const dialogWords = (subject: Subject, outcome: Outcome): { title: TranslationKey; hint: TranslationKey } =>
    subject !== 'INCOMPLETE' ? { title: 'exc_excuse', hint: 'exc_excuse_hint' }
        : outcome === 'ACCEPTED' ? { title: 'exc_mark_absent', hint: 'exc_mark_absent_hint' }
            : { title: 'exc_accept_as_is', hint: 'exc_accept_as_is_hint' }
type Data = {
    late: Row[]; early: Row[]; absent: Row[]; incomplete: Row[]; departure: Row[]; overtime: Row[]; decided: Decided[]
    counts: { late: number; early: number; absent: number; incomplete: number; departure: number; overtime: number; permissions: number | null; missing: number | null; unmatched: number | null; faceOverdue?: number | null }
    /** Kinds with more than the list shows. */
    capped?: Record<string, boolean>
    /** What deducting all per policy would take, past the list's limit too; null for whoever corrects nobody, absent from a server still on the code before it. */
    deductible?: { lateness: number; earlyLeave: number; absence: number; asked: boolean; own: boolean } | null
}
type Kind = 'lateEarly' | 'absent' | 'incomplete' | 'departure' | 'overtime' | 'decided'
/** A late arrival or an early leave, one row each. */
/** Whose a row is: their name in English, and in Arabic where they have one (PR 420). */
type Named = { name: string; nameAr?: string | null }
type LateEarly = { key: string; r: Row; subject: 'LATENESS' | 'EARLY_LEAVE'; minutes: number; rule: RuleOutcome }

const KINDS: Kind[] = ['lateEarly', 'absent', 'incomplete', 'departure', 'overtime', 'decided']
const KIND_LABEL: Record<Kind, TranslationKey> = { lateEarly: 'exc_tab_late', absent: 'exc_tab_absent', incomplete: 'exc_tab_incomplete', departure: 'exc_tab_departure', overtime: 'exc_tab_overtime', decided: 'exc_tab_decided' }
const NOTE_KEY: Record<string, TranslationKey> = { FREE_OCCURRENCE: 'day_note_free', ESCALATED: 'day_note_escalated', CAPPED: 'day_note_capped' }

export default function ExceptionsTab({ q, companyId, today, topics }: { q: string; companyId: string | null; today: string; topics: string[] }) {
    const { t, locale } = useLanguage()
    // Whose, in the page's language, or the one they have (LATER_CHANGES_PLAN.md §3.1, step 8i, PR 420).
    const named = (x: Named) => nameIn(locale, { en: x.name, ar: x.nameAr })
    const { num, amount, minutes: minutesText, days: daysWord, clock, date } = useFigures()
    const { showToast } = useToast()
    const p = useCan()
    const { data: session } = useSession()
    const me = session?.user?.id
    // Only days that are over have exceptions: up to yesterday, the
    // company's, and with no month in the address, yesterday's month.
    const yesterday = useMemo(() => {
        const d = new Date(`${today}T00:00:00Z`)
        d.setUTCDate(d.getUTCDate() - 1)
        return d.toISOString().slice(0, 10)
    }, [today])
    const period = useMonthInAddress(today, yesterday)
    const { params, pathname, router, year, monthNumber, month, monthName, setPeriod, months, years } = period
    const { day, setDay, days, dayName } = useDayInAddress(period, yesterday)
    const from = day ? `${month}-${pad(day)}` : `${month}-01`
    const end = day ? from : lastDayOf(month)
    const to = end < yesterday ? end : yesterday
    const over = from <= to

    // The kind, kept in the address, so a reload or a link opens on it.
    const linked = params.get('kind') as Kind | null
    const kind: Kind = linked && KINDS.includes(linked) ? linked : 'lateEarly'
    const setKind = (k: Kind) => {
        const next = new URLSearchParams(params.toString())
        next.set('kind', k)
        router.replace(`${pathname}?${next.toString()}`, { scroll: false })
    }
    const tabHref = (tab: 'numbers' | 'face') => {
        const next = new URLSearchParams(params.toString())
        next.set('tab', tab)
        next.delete('kind')
        return `${pathname}?${next.toString()}`
    }

    const [excusing, setExcusing] = useState<{ row: Named & { userId: string; date: string }; subject: Subject; outcome: Outcome } | null>(null)
    const [rejecting, setRejecting] = useState<Row | null>(null)
    // A day's overtime, being approved in part.
    const [parting, setParting] = useState<Row | null>(null)
    const [reason, setReason] = useState('')
    const [reasonError, setReasonError] = useState<string | undefined>()
    const [adding, setAdding] = useState<Row | null>(null)
    const [leaving, setLeaving] = useState<Row | null>(null)
    // Everything nobody reviewed, being deducted per policy at once (LATER_CHANGES_PLAN.md §7.85).
    // Kept as the list it was asked on, so it goes with a change of month, day or person.
    const [deductingAll, setDeductingAll] = useState<string | null>(null)

    const { data: peopleBody } = useSWR(`/api/attendance/people?${q}`, fetcher)
    const people: Person[] = useMemo(() => peopleBody?.data?.people ?? [], [peopleBody])
    // Whose, as on Days. Somebody not among those listed, as after another company is picked, is
    // everyone, as the field then says: the page has the people before it opens this tab.
    const [picked, setPicked] = useAddressState<string>('exceptionsOf', '')
    const personId = people.some(x => x.id === picked) ? picked : ''
    const listUrl = over ? `/api/attendance/exceptions?${q}from=${from}&to=${to}${personId ? `&userId=${encodeURIComponent(personId)}` : ''}` : null
    const { data: body, error, isValidating, mutate } = useSWR(listUrl, fetcher)
    const data: Data | undefined = body?.data
    const companyField = companyId ? { companyId } : {}

    const lateEarly: LateEarly[] = data ? [
        ...data.late.map(r => ({ key: `${r.id}:LATENESS`, r, subject: 'LATENESS' as const, minutes: r.lateMinutes, rule: r.breakdown.lateness })),
        ...data.early.map(r => ({ key: `${r.id}:EARLY_LEAVE`, r, subject: 'EARLY_LEAVE' as const, minutes: r.earlyLeaveMinutes, rule: r.breakdown.earlyLeave })),
    // A day's in the page's order: on an Arabic page, Arabic names first, in Arabic order (PR 420).
    ].sort((a, b) => b.r.date.localeCompare(a.r.date) || named(a.r).localeCompare(named(b.r), locale)) : []

    // Drawn again as attendance changes, and as the requests it counts do (part 2), while open
    // (REALTIME_PLAN.md, part 4c): at most every 30 seconds, whichever it hears, as a flagged
    // check-in sends both (found by Codex on PR 265). A row someone else added or changed in the
    // list shown is tinted, by the list's own key; the person's own decisions aren't.
    useWantedChannels(topics)
    useLive(['attendance', 'requests'], () => { void mutate() })
    const shown: { key: string; row: unknown }[] | null = !data ? null
        : kind === 'lateEarly' ? lateEarly.map(x => ({ key: x.key, row: x }))
        : kind === 'decided' ? data.decided.map(d => ({ key: d.id, row: d }))
        : data[kind].map(r => ({ key: r.id, row: r }))
    const arrivals = useArrivalsIn(['attendance', 'requests'], `${listUrl}#${kind}`, shown, x => x.key)
    const action = useBusyAction(arrivals.own)

    const act = (key: string, url: string, init: RequestInit, done: TranslationKey) => action.run(key, async () => {
        const r = await send(url, init, t('punch_failed'))
        if (!r.ok) { showToast(r.error, 'error'); return false }
        showToast(t(done), 'success')
        arrivals.saved()
        await mutate()
        return true
    })
    const decide = (row: { userId: string; date: string }, subject: Subject, outcome: Outcome, why?: string) =>
        act(`${outcome}:${row.userId}:${row.date}:${subject}`, '/api/attendance/decisions', json('POST', { ...companyField, userId: row.userId, date: row.date, subject, outcome, reason: why ?? null }), decisionWord(subject, outcome))
    const overtime = (row: Row, status: 'APPROVED' | 'REJECTED', note?: string, part?: number) =>
        act(`${status}:${row.id}`, '/api/attendance/overtime', json('POST', { ...companyField, userId: row.userId, date: row.date, status, ...(part ? { minutes: part } : {}), note: note || null }), status === 'APPROVED' ? 'req_approved' : 'req_rejected')
    const corrects = (row: { userId: string; teamLeaderId: string | null }) => row.userId !== me && p.canFor('attendance.correct', row.userId, row.teamLeaderId)
    const approvesOvertime = (row: Row) => row.userId !== me && p.canFor('attendance.approve_overtime', row.userId, row.teamLeaderId)

    const deductible = p.scope('attendance.correct') ? data?.deductible : null
    const mayDeductAll = !!deductible && deductible.lateness + deductible.earlyLeave + deductible.absence > 0
    const deductAll = () => act('deductAll', '/api/attendance/decisions/all', json('POST', { ...companyField, from, to, userId: personId || null }), 'exc_accepted')
        .then(ok => { if (ok) setDeductingAll(null) })

    // Taken by both: correcting their attendance, and approving their leave.
    const approvesLeave = (row: { userId: string; teamLeaderId: string | null }) => row.userId !== me && p.canFor('dayoff.approve', row.userId, row.teamLeaderId)
    // Leave they asked for that waits is approved as it is; with none, the day is recorded as leave (ATTENDANCE_PLAN.md §13.1).
    const saveLeave = (row: Row, { type, days, from: source, reason: why }: LeaveChoice) => {
        const asked = row.leave?.asked
        void (asked
            ? act(`leave:${row.id}`, `/api/admin/day-off-requests/${asked.id}`, json('PATCH', { status: 'APPROVED', daysToDeduct: days, deductionType: source }), 'exc_leave_approved')
            : act(`leave:${row.id}`, '/api/attendance/absence-leave', json('POST', { ...companyField, userId: row.userId, date: row.date, type, days, from: source, reason: why }), 'exc_leave_done')
        ).then(ok => { if (ok) setLeaving(null) })
    }

    // Excusing, and settling a day with one scan, each ask why (PR 275).
    const openExcuse = (row: Named & { userId: string; date: string }, subject: Subject, outcome: Outcome = 'EXCUSED') => { setReason(''); setReasonError(undefined); setExcusing({ row, subject, outcome }) }
    const openReject = (row: Row) => { setReason(''); setReasonError(undefined); setRejecting(row) }
    // Not while it works: closing then would hide the answer.
    const closeExcuse = () => { if (!action.running) setExcusing(null) }
    const closeReject = () => { if (!action.running) setRejecting(null) }
    const excuse = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (!excusing) return
        const form = e.currentTarget
        if (reason.trim().length < 3) {
            setReasonError(t('punch_reason_required'))
            requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
            return
        }
        // Refused, it stays open with the reason typed, to try again.
        void decide(excusing.row, excusing.subject, excusing.outcome, reason.trim()).then(ok => { if (ok) setExcusing(null) })
    }
    const reject = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (!rejecting) return
        void overtime(rejecting, 'REJECTED', reason.trim()).then(ok => { if (ok) setRejecting(null) })
    }

    const c = data?.counts
    const cap = data?.capped ?? {}
    const counts: Record<Kind, { n: number | undefined; more?: boolean }> = {
        lateEarly: { n: c ? c.late + c.early : undefined, more: cap.late || cap.early },
        absent: { n: c?.absent, more: cap.absent },
        incomplete: { n: c?.incomplete, more: cap.incomplete },
        departure: { n: c?.departure, more: cap.departure },
        overtime: { n: c?.overtime, more: cap.overtime },
        decided: { n: data?.decided.length },
    }
    const kindLabel = (k: Kind) => {
        const { n, more } = counts[k]
        return n === undefined ? t(KIND_LABEL[k]) : `${t(KIND_LABEL[k])} (${num(n)}${more ? '+' : ''})`
    }

    // What waits elsewhere: a tile each, opening where it's decided (DESIGN.md §5.5). It's everyone's,
    // so the server counts none of it for one person.
    const waitingRequests = (c?.permissions ?? 0) + (c?.missing ?? 0)
    const waiting: Tile[] = [
        ...(waitingRequests > 0 ? [{ label: t('exc_tile_requests'), value: num(waitingRequests), href: '/dashboard/requests?tab=review' }] : []),
        ...((c?.unmatched ?? 0) > 0 ? [{ label: t('exc_tile_unmatched'), value: num(c!.unmatched!), href: tabHref('numbers') }] : []),
        ...((c?.faceOverdue ?? 0) > 0 ? [{ label: t('exc_tile_face'), value: num(c!.faceOverdue!), href: tabHref('face') }] : []),
    ]

    // One day's list is on that day, a month's in it (found in the interface audit, PR 151).
    const listTitle = dayName ? t('exc_list_title_day').replace('{day}', dayName) : t('exc_list_title').replace('{period}', monthName)
    // A day's punches, from and to; none for a day with no punch, where it said —–— (found in the interface audit, PR 151).
    const times = (r: Row) => (r.firstIn || r.lastOut ? <bdi>{r.firstIn ? clock(r.firstIn) : '—'}–{r.lastOut ? clock(r.lastOut) : '—'}</bdi> : null)
    const note = (rule: RuleOutcome) => (rule.note && NOTE_KEY[rule.note] ? t(NOTE_KEY[rule.note]).replace('{n}', num(rule.occurrence)) : null)
    const who = (r: Named & { date: string }) => <ItemTitle title={date(r.date)} detail={named(r)} />
    // What a decision was about: a day with one scan is named as its tab is.
    const subjectWord = (subject: Subject) => (subject === 'INCOMPLETE' ? t('exc_tab_incomplete') : t(`audit_value_${subject}` as TranslationKey))
    const busyKey = (key: string) => action.is(key)
    const leaveButton = (row: Row) => row.leave && approvesLeave(row) ? (
        <Button size="sm" disabled={action.running} onClick={() => setLeaving(row)}>{t(row.leave.asked ? 'exc_leave_review' : 'exc_leave')}</Button>
    ) : null
    const decisionButtons = (row: Row, subject: Subject) => corrects(row) ? (
        <span className="ui-row-actions">
            <Button variant="primary" size="sm" disabled={action.running} onClick={() => openExcuse(row, subject)}>{t('exc_excuse')}</Button>
            <Button size="sm" disabled={action.running} busy={busyKey(`ACCEPTED:${row.userId}:${row.date}:${subject}`)} onClick={() => { void decide(row, subject, 'ACCEPTED') }}>{t('exc_accept')}</Button>
            {subject === 'ABSENCE' && leaveButton(row)}
        </span>
    ) : null
    const actionsColumn = <T,>(cell: (row: T) => React.ReactNode): Column<T> => ({ key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell })

    const leaveName = (type: string) => t(DAY_OFF_TYPE_LABEL[type] ?? 'regular_day_off')
    const leaveWaits = (r: Row) => (r.leave?.asked ? t('exc_leave_waits').replace('{type}', leaveName(r.leave.asked.type)) : null)
    // What it was turned into: its type, then what its days came out of.
    const leaveTook = ({ leave }: Decided) => {
        if (!leave?.type) return null
        const took = !leave.days ? t('exc_leave_no_days')
            : t(leave.from === 'SALARY' ? 'exc_leave_from_salary' : 'exc_leave_from_credit').replace('{days}', daysWord(leave.days))
        return t('exc_leave_took').replace('{type}', leaveName(leave.type)).replace('{took}', took)
    }

    const lateWhat = (x: LateEarly) => t(x.subject === 'LATENESS' ? 'exc_late_n' : 'exc_early_n').replace('{n}', num(x.minutes))
    const ruleDays = (rule: RuleOutcome) => (rule.days > 0 ? daysWord(rule.days) : '—')

    const empty = <EmptyState icon={CheckCircleIcon} title={t('exc_none')} />
    const list = (() => {
        if (!data) return null
        const label = t(KIND_LABEL[kind])
        if (kind === 'lateEarly') return (
            <DataList<LateEarly> caption={label} rows={lateEarly} rowKey={x => x.key} arrived={arrivals.arrived} empty={empty}
                columns={[
                    { key: 'date', header: t('punch_date'), cell: x => who(x.r) },
                    { key: 'what', header: t('exc_what'), cell: x => <>{lateWhat(x)}{times(x.r) && <div className="ui-item-detail">{times(x.r)}</div>}{note(x.rule) && <div className="ui-item-detail">{note(x.rule)}</div>}</> },
                    { key: 'deduction', header: t('day_deduction'), align: 'end', cell: x => ruleDays(x.rule) },
                    actionsColumn<LateEarly>(x => decisionButtons(x.r, x.subject)),
                ]}
                card={x => <ListCard title={date(x.r.date)} details={[
                    { icon: UserIcon, text: named(x.r) },
                    { icon: ClockIcon, text: <span>{lateWhat(x)}{times(x.r) && <>, {times(x.r)}</>}</span> },
                    ...(note(x.rule) ? [{ icon: InfoIcon, text: note(x.rule) }] : []),
                    ...(x.rule.days > 0 ? [{ icon: CoinsIcon, text: <span>{t('day_deduction')}: {ruleDays(x.rule)}</span> }] : []),
                ]} foot={decisionButtons(x.r, x.subject) ?? undefined} />} />
        )
        if (kind === 'absent') return (
            <DataList<Row> caption={label} rows={data.absent} rowKey={r => r.id} arrived={arrivals.arrived} empty={empty}
                columns={[
                    { key: 'date', header: t('punch_date'), cell: r => <ItemTitle title={date(r.date)} detail={named(r)} details={leaveWaits(r) ? [{ icon: CalendarBlankIcon, text: leaveWaits(r) }] : []} /> },
                    { key: 'deduction', header: t('day_deduction'), align: 'end', cell: r => (r.deductionMinor ? <bdi>{amount(r.deductionMinor)}</bdi> : '—') },
                    actionsColumn<Row>(r => decisionButtons(r, 'ABSENCE')),
                ]}
                card={r => <ListCard title={date(r.date)} details={[
                    { icon: UserIcon, text: named(r) },
                    ...(r.deductionMinor ? [{ icon: CoinsIcon, text: <span>{t('day_deduction')}: <bdi>{amount(r.deductionMinor)}</bdi></span> }] : []),
                    ...(leaveWaits(r) ? [{ icon: CalendarBlankIcon, text: leaveWaits(r) }] : []),
                ]} foot={decisionButtons(r, 'ABSENCE') ?? undefined} />} />
        )
        if (kind === 'incomplete') {
            // The scan that's missing added first, as it most often is; or the day marked absent, or
            // accepted as it is, each with a reason (decision 22, PR 275). Nobody is absent on a day off.
            const add = (r: Row) => (corrects(r) ? (
                <span className="ui-row-actions">
                    <Button variant="primary" size="sm" disabled={action.running} onClick={() => setAdding(r)}>{t('punch_add')}</Button>
                    {r.expectedStartMinutes != null && <Button size="sm" disabled={action.running} onClick={() => openExcuse(r, 'INCOMPLETE', 'ACCEPTED')}>{t('exc_mark_absent')}</Button>}
                    <Button size="sm" disabled={action.running} onClick={() => openExcuse(r, 'INCOMPLETE', 'EXCUSED')}>{t('exc_accept_as_is')}</Button>
                </span>
            ) : null)
            return (
                <DataList<Row> caption={label} rows={data.incomplete} rowKey={r => r.id} arrived={arrivals.arrived} empty={empty}
                    columns={[
                        { key: 'date', header: t('punch_date'), cell: who },
                        { key: 'punched', header: t('exc_punched'), cell: r => <><bdi>{r.firstIn ? clock(r.firstIn) : '—'}</bdi><div className="ui-item-detail">{t('day_unpriced_incomplete')}</div></> },
                        actionsColumn<Row>(add),
                    ]}
                    card={r => <ListCard title={date(r.date)} details={[
                        { icon: UserIcon, text: named(r) },
                        { icon: ClockIcon, text: <span>{t('exc_punched')}: <bdi>{r.firstIn ? clock(r.firstIn) : '—'}</bdi></span> },
                        { icon: InfoIcon, text: t('day_unpriced_incomplete') },
                    ]} foot={add(r) ?? undefined} />} />
            )
        }
        if (kind === 'departure') {
            // A departure to confirm (§6.9, PR 274): the scan that's missing added first, as it most
            // often is; or the early leave accepted, then charged, or excused, with a reason, as on Late / early.
            const settle = (r: Row) => (corrects(r) ? (
                <span className="ui-row-actions">
                    <Button variant="primary" size="sm" disabled={action.running} onClick={() => setAdding(r)}>{t('exc_add_departure')}</Button>
                    <Button size="sm" disabled={action.running} busy={busyKey(`ACCEPTED:${r.userId}:${r.date}:EARLY_LEAVE`)} onClick={() => { void decide(r, 'EARLY_LEAVE', 'ACCEPTED') }}>{t('exc_accept')}</Button>
                    <Button size="sm" disabled={action.running} onClick={() => openExcuse(r, 'EARLY_LEAVE')}>{t('exc_excuse')}</Button>
                </span>
            ) : null)
            const early = (r: Row) => t('exc_early_n').replace('{n}', num(r.earlyLeaveMinutes))
            return (
                <DataList<Row> caption={label} rows={data.departure} rowKey={r => r.id} arrived={arrivals.arrived} empty={empty}
                    columns={[
                        { key: 'date', header: t('punch_date'), cell: who },
                        { key: 'what', header: t('exc_what'), cell: r => <>{early(r)}{times(r) && <div className="ui-item-detail">{times(r)}</div>}<div className="ui-item-detail">{t('day_unpriced_to_confirm')}</div></> },
                        actionsColumn<Row>(settle),
                    ]}
                    card={r => <ListCard title={date(r.date)} details={[
                        { icon: UserIcon, text: named(r) },
                        { icon: ClockIcon, text: <span>{early(r)}{times(r) && <>, {times(r)}</>}</span> },
                        { icon: InfoIcon, text: t('day_unpriced_to_confirm') },
                    ]} foot={settle(r) ?? undefined} />} />
            )
        }
        if (kind === 'overtime') {
            const decideOvertime = (r: Row) => (approvesOvertime(r) ? (
                <span className="ui-row-actions">
                    <Button variant="primary" size="sm" disabled={action.running} busy={busyKey(`APPROVED:${r.id}`)} onClick={() => { void overtime(r, 'APPROVED') }}>{t('req_approve')}</Button>
                    <Button size="sm" disabled={action.running} onClick={() => setParting(r)}>{t('exc_overtime_part')}</Button>
                    <Button size="sm" disabled={action.running} onClick={() => openReject(r)}>{t('req_reject')}</Button>
                </span>
            ) : null)
            return (
                <DataList<Row> caption={label} rows={data.overtime} rowKey={r => r.id} arrived={arrivals.arrived} empty={empty}
                    columns={[
                        { key: 'date', header: t('punch_date'), cell: who },
                        { key: 'overtime', header: t('day_overtime'), cell: r => <>{minutesText(r.overtimeMinutes)}{times(r) && <div className="ui-item-detail">{times(r)}</div>}</> },
                        actionsColumn<Row>(decideOvertime),
                    ]}
                    card={r => <ListCard title={date(r.date)} details={[
                        { icon: UserIcon, text: named(r) },
                        { icon: ClockIcon, text: <span>{minutesText(r.overtimeMinutes)}{times(r) && <>, {times(r)}</>}</span> },
                    ]} foot={decideOvertime(r) ?? undefined} />} />
            )
        }
        const badge = (d: Decided) => d.leave ? <StatusBadge tone="good">{t('exc_outcome_leave')}</StatusBadge> : <StatusBadge tone={d.outcome === 'EXCUSED' ? 'good' : 'neutral'}>{t(outcomeWord(d.subject, d.outcome))}</StatusBadge>
        // Leave is taken back by whoever may approve it too.
        const undo = (d: Decided) => (corrects(d) ? (d.leave && !approvesLeave(d) ? null :
            <Button size="sm" disabled={action.running} busy={busyKey(`undo:${d.id}`)} onClick={() => { void act(`undo:${d.id}`, `/api/attendance/decisions/${d.id}`, { method: 'DELETE' }, 'exc_undone') }}>{t('exc_undo')}</Button>
        ) : null)
        return (
            <DataList<Decided> caption={label} rows={data.decided} rowKey={d => d.id} arrived={arrivals.arrived} empty={empty}
                columns={[
                    { key: 'date', header: t('punch_date'), cell: who },
                    { key: 'what', header: t('exc_what'), cell: d => subjectWord(d.subject) },
                    { key: 'decision', header: t('req_decision'), cell: d => <>{badge(d)}{leaveTook(d) && <div className="ui-item-detail">{leaveTook(d)}</div>}{d.reason && <div className="ui-item-detail">{d.reason}</div>}</> },
                    actionsColumn<Decided>(undo),
                ]}
                card={d => <ListCard title={date(d.date)} status={badge(d)} details={[
                    { icon: UserIcon, text: named(d) },
                    { icon: InfoIcon, text: subjectWord(d.subject) },
                    ...(leaveTook(d) ? [{ icon: CalendarBlankIcon, text: leaveTook(d) }] : []),
                    ...(d.reason ? [{ icon: InfoIcon, text: d.reason }] : []),
                ]} foot={undo(d) ?? undefined} />} />
        )
    })()

    // Which day and what, so the one meant is the one decided.
    const facts = (row: Named & { date: string }, what: string) => (
        <Details items={[{ label: t('punch_person'), value: named(row) }, { label: t('punch_date'), value: date(row.date) }, { label: t('exc_what'), value: what }]} />
    )

    return (
        <>
            <PeriodBar>
                <Field label={t('day_month')}>{f => (
                    <Select {...f} value={String(monthNumber)} onChange={e => setPeriod(year, Number(e.target.value))} options={months} />
                )}</Field>
                <Field label={t('year')}>{f => (
                    <Select {...f} value={String(year)} onChange={e => setPeriod(Number(e.target.value), monthNumber)} options={years} />
                )}</Field>
                <Field label={t('punch_day')}>{f => (
                    <Select {...f} value={day ? String(day) : ''} onChange={e => setDay(e.target.value ? Number(e.target.value) : null)} options={days} />
                )}</Field>
                <Field label={t('punch_person')}>{f => (
                    <Select {...f} value={personId} onChange={e => setPicked(e.target.value)} options={[{ value: '', label: t('punch_everyone') }, ...personChoices(people, locale)]} />
                )}</Field>
            </PeriodBar>

            {waiting.length > 0 && <TotalTiles items={waiting} />}

            <Section title={listTitle} action={mayDeductAll && <Button disabled={action.running} onClick={() => setDeductingAll(listUrl)}>{t('exc_accept_all')}</Button>}>
                <p className="ui-hint">{t('exc_hint')}</p>
                {!over ? (
                    <div className="ui-panel"><EmptyState icon={HourglassIcon} title={t('exc_not_over')} /></div>
                ) : error ? (
                    <div className="ui-panel">
                        <EmptyState icon={WarningCircleIcon} title={t('exc_load_failed')} detail={(error as SWRError).info?.error}
                            action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                    </div>
                ) : !data ? (
                    <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                ) : (
                    <>
                        <Tabs label={t('exc_kinds')} idPrefix="exc-kind" value={kind} onChange={setKind}
                            items={KINDS.map(k => ({ value: k, label: kindLabel(k), controls: 'exc-kind-panel' }))} />
                        <div role="tabpanel" id="exc-kind-panel" aria-labelledby={`exc-kind-${kind}`}>{list}</div>
                    </>
                )}
            </Section>

            {/* Adding the punch that's missing is the person's own, said to the list as it starts. */}
            <ActionStarts.Provider value={arrivals.own}>
                {adding && (
                    <AddPunchDialog
                        today={today}
                        companyId={companyId}
                        people={people.filter(x => x.id === adding.userId)}
                        initial={{ userId: adding.userId, date: checkoutDate(adding.date, adding.expectedEndMinutes), direction: 'OUT' }}
                        onClose={() => setAdding(null)}
                        onAdded={() => { setAdding(null); arrivals.saved(); void mutate() }}
                    />
                )}
            </ActionStarts.Provider>

            {/* Excused, it isn't charged: it asks why, kept with the day and in the audit log. */}
            <Dialog open={excusing !== null} onClose={closeExcuse} title={t(excusing ? dialogWords(excusing.subject, excusing.outcome).title : 'exc_excuse')}>
                {excusing && (
                    <form className="ui-form" noValidate onSubmit={excuse}>
                        {facts(excusing.row, subjectWord(excusing.subject))}
                        <p>{t(dialogWords(excusing.subject, excusing.outcome).hint)}</p>
                        <Field label={t('punch_reason')} error={reasonError}>{f => (
                            <TextArea {...f} name="reason" value={reason} disabled={action.running}
                                onChange={e => { setReason(e.target.value); setReasonError(undefined) }} />
                        )}</Field>
                        <DialogActions>
                            <Button onClick={closeExcuse} disabled={action.running}>{t('cancel')}</Button>
                            <Button variant="primary" type="submit" disabled={action.running} busy={action.running}>{t(dialogWords(excusing.subject, excusing.outcome).title)}</Button>
                        </DialogActions>
                    </form>
                )}
            </Dialog>

            {/* All of it at once: how many of each, and what stays for somebody to decide. */}
            <Dialog open={mayDeductAll && deductingAll === listUrl} onClose={() => { if (!action.running) setDeductingAll(null) }} title={t('exc_accept_all')}
                actions={<>
                    <Button onClick={() => setDeductingAll(null)} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="primary" onClick={() => { void deductAll() }} disabled={action.running} busy={busyKey('deductAll')}>{t('exc_accept_all')}</Button>
                </>}
            >
                {deductible && <>
                    <Details items={[
                        { label: t('exc_accept_all_period'), value: dayName ?? monthName },
                        ...people.filter(x => x.id === personId).map(x => ({ label: t('punch_person'), value: named(x) })),
                        ...(deductible.lateness > 0 ? [{ label: t('exc_accept_all_late'), value: num(deductible.lateness) }] : []),
                        ...(deductible.earlyLeave > 0 ? [{ label: t('exc_accept_all_early'), value: num(deductible.earlyLeave) }] : []),
                        ...(deductible.absence > 0 ? [{ label: t('exc_accept_all_absent'), value: num(deductible.absence) }] : []),
                    ]} />
                    <p>{t('exc_accept_all_msg')}</p>
                    {(deductible.asked || deductible.own) && <>
                        <p>{t('exc_accept_all_not')}</p>
                        <ul className="ui-dialog-list">
                            {deductible.asked && <li>{t('exc_accept_all_asked')}</li>}
                            {deductible.own && <li>{t('exc_accept_all_own')}</li>}
                        </ul>
                    </>}
                    <p>{t('exc_accept_all_undo')}</p>
                </>}
            </Dialog>

            {leaving?.leave && (
                <AbsenceLeaveDialog key={leaving.id} name={named(leaving)} day={leaving.date} offer={leaving.leave} busy={action.running}
                    onClose={() => { if (!action.running) setLeaving(null) }} onSave={choice => saveLeave(leaving, choice)} />
            )}

            {/* Part of it approved: how much, and what's left isn't paid. */}
            {parting && (
                <OvertimePartDialog key={parting.id} title={t('exc_overtime_part_title')} confirm={t('req_approve')}
                    person={named(parting)} date={date(parting.date)} minutes={parting.overtimeMinutes} running={action.running}
                    onClose={() => setParting(null)}
                    onApprove={(part, why) => { void overtime(parting, 'APPROVED', why, part).then(ok => { if (ok) setParting(null) }) }} />
            )}

            {/* Turning overtime down: why is the decider's to say, or not. */}
            <Dialog open={rejecting !== null} onClose={closeReject} title={t('req_reject')}>
                {rejecting && (
                    <form className="ui-form" noValidate onSubmit={reject}>
                        {facts(rejecting, minutesText(rejecting.overtimeMinutes))}
                        <p>{t('req_reject_hint')}</p>
                        <Field label={t('punch_reason')}>{f => (
                            <TextArea {...f} name="reason" value={reason} disabled={action.running} onChange={e => setReason(e.target.value)} />
                        )}</Field>
                        <DialogActions>
                            <Button onClick={closeReject} disabled={action.running}>{t('cancel')}</Button>
                            <Button variant="danger" type="submit" disabled={action.running} busy={action.running}>
                                {t('req_reject')}
                            </Button>
                        </DialogActions>
                    </form>
                )}
            </Dialog>
        </>
    )
}
