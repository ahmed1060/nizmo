'use client'
import { useCallback, useState } from 'react'
import useSWR from 'swr'
import useSWRInfinite from 'swr/infinite'
import { BuildingsIcon, HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { fetcher, SWRError } from '@/lib/swr-fetcher'
import { useSession } from 'next-auth/react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Card, Details, Dialog, DisclosureRow, EmptyState, Field, Page, PageHeader, PeriodBar, Row, Section, SectionLink, Select, StatusBadge, TextArea, TotalTiles, type StatusTone, type Tile } from '@/components/ui'
import { useCan } from '@/lib/useCan'
import { useFeatures } from '@/lib/features/useFeatures'
import { useBusyAction } from '@/lib/useBusyAction'
import { dayLabel } from '@/lib/cash-advances'
import { addressWithPeriod, periodFromAddress, yearsAround } from '@/lib/period-address'
import type { TranslationKey } from '@/lib/translations'
import { payslipLineLabel } from '@/lib/payslip-line-label'
import { nameIn } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { waitingInAll } from '@/lib/payroll-waits'
import { ApproveWarnings, WaitingDecisions, type ToSettle } from './SettleFirst'
import { ChangePaydayDialog } from './ChangePaydayDialog'
import { SuspendedDaysDialog, type SuspendedDays } from './SuspendedDaysDialog'
import { DebtsOverLimit, type DebtsOverView } from './DebtsOverLimit'


/**
 * The register: one month, everybody in it, and what changed.
 *
 * Laid out in the order somebody actually reviews it. The totals first, because
 * that is the number being signed off. Then what moved since last month, which
 * is the only question a reviewer can really answer from one screen. Then the
 * things that are not settled — undecided suspensions, people whose month could
 * not be computed — before the list itself, so nothing that needs a decision is
 * below a long table.
 *
 * On the building blocks throughout (UI_PLAN.md §5 step 5): the page header,
 * the month it's for (DESIGN.md §5.3), paying and sending, the totals, the
 * review cards, everyone on the register, and what people owe.
 */

type Line = { kind: 'EARNING' | 'DEDUCTION'; label: string; amountMinor: number; source: string; sourceId?: string | null }
type Debt = { id: string; userId: string; name: string; nameAr?: string | null; amount: number; originalAmount: number; recoveredAmount: number; dueDate: string; dueDay: string; source: string }
/** The mission allowance (ATTENDANCE_PLAN.md §6.10, PR 288) is absent from a server still on the code before it. */
type AttendanceMoney = { lateness: number; earlyLeave: number; absence: number; overtime: number; missionAllowance?: number }
type Discrepancy = { id: string; userId: string; name: string; nameAr?: string | null; date: string; paidStatus: string; nowStatus: string | null; differenceMinor: number; allowanceMinor?: number; resolvedAt: string | null; resolution: string | null }
type Entry = {
    userId: string
    name: string
    /** In Arabic, or none: each name is shown in the page's language (LATER_CHANGES_PLAN.md §3.1, 8m). */
    nameAr?: string | null
    lines: Line[]
    totals: { earningsMinor: number; deductionsMinor: number; netMinor: number; carriedMinor: number }
    daysPaid: number
    wholeMonth: boolean
    undecidedDays: number
    excluded: boolean
    exclusionReason?: string
}
type PersonVariance = {
    userId: string; name: string; nameAr?: string | null
    previousMinor: number | null; currentMinor: number | null
    deltaMinor: number; kind: 'NEW' | 'GONE' | 'CHANGED' | 'SAME'
}
type View = {
    year: number
    month: number
    payrollDay: number
    /** The month's payday as a date, and whether it was changed for it (LATER_CHANGES_PLAN.md §7.10, PR 430). */
    payday?: { date: string; changed: boolean }
    /** Its attendance period, and from when it may be approved. */
    period?: { from: string; to: string }
    approvableFrom?: string
    periodOver?: boolean
    /** The month after is approved, so this one's attendance can't change (review on PR 430). */
    nextApproved?: boolean
    /** A contract ending this month is settled, so its attendance can't change either (Codex review on PR 430). */
    endSettled?: boolean
    /** When payroll closes by the settings: the latest a changed month's attendance can end. */
    settingClose?: string
    status: 'DRAFT' | 'APPROVED' | 'PAID'
    delivery: { paidAt: string | null; batchSize: number; sent: number; sendable: number; unsent: number } | null
    payslipIds: Record<string, string>
    register: {
        entries: Entry[]
        payableMinor: number
        carriedMinor: number
        includedCount: number
        excludedCount: number
        pendingDecisions: { userId: string; name: string; nameAr?: string | null; undecidedDays: number }[]
        /** Whose suspended days are all decided (LATER_CHANGES_PLAN.md §7.71); absent from a server still on the code before it. */
        decidedSuspensions?: { userId: string; name: string; nameAr?: string | null; deducted: number; paid: number }[]
    }
    refused: { userId: string; name: string; nameAr?: string | null; reason: string }[]
    variance: { previousTotalMinor: number; currentTotalMinor: number; deltaMinor: number; people: PersonVariance[] } | null
    sinceDraft: { deltaMinor: number; people: PersonVariance[] } | null
    draftSavedAt: string | null
    /** `dueDay` is the day it's due in the company's zone (PR 145). */
    debts: Debt[]
    /** What attendance costs this month: on the payslips once it reaches payroll, else the dry run (ATTENDANCE_PLAN.md §12, §20). */
    attendance?: { reachesPayroll: boolean; from: string | null; byPerson: Record<string, AttendanceMoney>; discrepanciesOpen: number }
    /** What approving a draft waits on, and warns of (LATER_CHANGES_PLAN.md §7.85). */
    toSettle?: ToSettle | null
    /** Whose debts take more than the company's limit, on a draft (LATER_CHANGES_PLAN.md §7.12); absent from a server still on the code before it. */
    debtsOver?: DebtsOverView | null
}

/** How many of those who changed since last month are listed; the card says how many more. */
const VARIANCE_SHOWN = 8

/** A month's status, by what it means (DESIGN.md §2.3): a draft is neutral, approved and paid are done. */
const STATUS_TONE: Record<View['status'], StatusTone> = { DRAFT: 'neutral', APPROVED: 'good', PAID: 'good' }

export default function PayrollRegisterPage() {
    const { t, locale } = useLanguage()
    // A person in the page's language, or in the one they have (LATER_CHANGES_PLAN.md §3.1, 8m).
    const named = (person: { name: string; nameAr?: string | null }) => nameIn(locale, { en: person.name, ar: person.nameAr })
    // Several in a sentence, each kept in its own direction, joined as the page's language joins them.
    const listed = (people: any[]) => people.map(p => `\u2068${named(p)}\u2069`).join(locale === 'ar' ? '، ' : ', ')
    const { showToast } = useToast()
    const { data: session } = useSession()
    const isRtl = locale === 'ar'

    const now = new Date()
    // The month the page is about, kept in its address (DESIGN.md §5.3), so a
    // reload or a link opens on it: picking one replaces the address, keeping
    // the rest, the top bar's company among them.
    const params = useSearchParams()
    const pathname = usePathname()
    const router = useRouter()
    const { year, month } = periodFromAddress(params, now)
    const setPeriod = (y: number, m: number) => router.replace(addressWithPeriod(pathname, params.toString(), y, m), { scroll: false })
    const [open, setOpen] = useState<string | null>(null)
    // What a refusal said waits: shown when the register
    // read again can't, an approval undone having taken its recompute with
    // it (review on PR 276). Forgotten when the window opens again.
    const [refused, setRefused] = useState<ToSettle | null>(null)
    // Saving, approving, sending and marking paid: one at a time, and the
    // button that started it says so.
    const action = useBusyAction()
    // G3: a Super Admin has no companyId of their own — SuperAdmin has no such
    // column — so without one named the register resolved to no company and
    // answered 400. It's the company in view, picked in the top bar as on
    // every other page (decided on 2026-10-31): the page had a picker of its
    // own, so they picked it twice. All companies is none, and nothing is
    // chosen for them.
    const { selectedCompanyId } = useCompany()
    // Which confirmation is open, if any. One piece of state rather than three
    // booleans: only ever one of these is on screen, and three flags is three
    // chances for two to be true at once.
    const [confirming, setConfirming] = useState<
        | { kind: 'approve' }
        | { kind: 'paid' }
        | { kind: 'waive'; debt: Debt }
        | { kind: 'resolve'; discrepancy: Discrepancy }
        | null
    >(null)
    // Not while it works: closing then would hide the answer.
    const closeConfirm = () => { if (!action.running) setConfirming(null) }
    const openApprove = () => { setRefused(null); setConfirming({ kind: 'approve' }) }
    // Defaults to today, and is a date rather than a switch because a transfer
    // made on the 25th is usually recorded on the 27th, and stamping the 27th
    // makes the record disagree with the bank.
    const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10))
    // Change this month's payday (LATER_CHANGES_PLAN.md §7.10, PR 430).
    const [changingPayday, setChangingPayday] = useState(false)
    // Whose suspended days are being decided for the month (§7.71).
    const [deciding, setDeciding] = useState<SuspendedDays | null>(null)

    const isSuper = (session?.user as any)?.role === 'SUPER_ADMIN'
    const companyId = isSuper ? (selectedCompanyId ?? '') : ''
    // A confirmation is about the register it was given on. The company in
    // view follows the top bar in every tab, so it can change under an open
    // Approve: when the company or month changes, it goes, rather than carry
    // over to a register nobody reviewed (review on PR 144). Reset while rendering, so the new register is never drawn
    // with the old one's dialog open.
    const scope = `${companyId}/${year}/${month}`
    const [scopeShown, setScopeShown] = useState(scope)
    if (scope !== scopeShown) {
        setScopeShown(scope)
        setConfirming(null)
        setDeciding(null)
        setRefused(null)
    }
    const { can } = useCan()
    const features = useFeatures()

    const money = useCallback((minor: number) =>
        new Intl.NumberFormat(isRtl ? 'ar-EG' : 'en-EG', {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
        }).format(minor / 100), [isRtl])

    const signedMoney = useCallback((minor: number) =>
        `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${money(Math.abs(minor))}`, [money])

    // A Super Admin with no company chosen has not asked a question yet, and
    // nobody has until the session says who they are. Firing anyway is what
    // produced the 400 G3 fixed.
    const registerKey = !session || (isSuper && !companyId)
        ? null
        : `/api/payroll/${year}/${month}${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`
    // No other register stays up while this one loads, not even last month's:
    // Save draft, Approve and Mark as paid name the company, month and year
    // picked, not the ones on screen. The pickers stay, over a spinner.
    // Didn't load: the page says so, with the server's own word when it gave
    // one, and Try again (DESIGN.md §5.5).
    const { data, error, isValidating, mutate: load } = useSWR(registerKey, fetcher)
    const view: View | null = registerKey && !error ? (data?.data ?? null) : null
    // Anything of the month that waits for a decision, suspended days among
    // them: Approve says so in place of asking, until each is decided
    // (DESIGN.md §5.5; LATER_CHANGES_PLAN.md §7.85).
    const settle = view?.toSettle && waitingInAll(view.toSettle) > 0 ? view.toSettle : refused ?? view?.toSettle ?? null
    const suspended = view?.register.pendingDecisions ?? []
    const waits = (settle ? waitingInAll(settle) : 0) > 0 || suspended.length > 0
    // Attendance changed after a payroll was approved (§12.3): whenever any is
    // open, whatever the switch says now.
    // A page at a time: every open one is money owed, so none is cut off.
    type DiscrepancyPage = { data?: { open: Discrepancy[]; openCount: number; nextCursor: string | null } }
    const { data: discrepancyPages, mutate: reloadDiscrepancies, size: discrepancyPageCount, setSize: setDiscrepancyPageCount } = useSWRInfinite<DiscrepancyPage>(
        (i, previous: DiscrepancyPage | null) => {
            if (!view?.attendance?.discrepanciesOpen) return null
            if (i > 0 && !previous?.data?.nextCursor) return null
            const q = new URLSearchParams()
            if (companyId) q.set('companyId', companyId)
            if (i > 0) q.set('after', previous!.data!.nextCursor!)
            return `/api/attendance/discrepancies${q.size ? `?${q}` : ''}`
        }, fetcher)
    const discrepancies: Discrepancy[] = (discrepancyPages ?? []).flatMap(p => p.data?.open ?? [])
    const discrepanciesOpen = discrepancyPages?.[0]?.data?.openCount ?? 0
    const moreDiscrepancies = !!discrepancyPages?.[discrepancyPages.length - 1]?.data?.nextCursor
    // How a difference was settled, said in the dialog that marks it
    // resolved: kept as the record of how, so it's a few words at least.
    const [resolution, setResolution] = useState('')
    const [resolutionMissing, setResolutionMissing] = useState(false)
    const openResolve = (discrepancy: Discrepancy) => {
        setResolution('')
        setResolutionMissing(false)
        setConfirming({ kind: 'resolve', discrepancy })
    }
    const resolve = async (target: Discrepancy) => {
        if (resolution.trim().length < 3) {
            setResolutionMissing(true)
            // To the field, once it's marked, as a form's first error is.
            requestAnimationFrame(() => document.querySelector<HTMLElement>('textarea[name="resolution"]')?.focus())
            return
        }
        try {
            const res = await fetch(`/api/attendance/discrepancies/${target.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: resolution.trim() }) })
            const body = await res.json().catch(() => null)
            showToast(res.ok ? t('attpay_resolved') : (body?.error || t('error_generic')), res.ok ? 'success' : 'error')
            // Refused, it stays open with what was typed, to try again.
            if (res.ok) {
                reloadDiscrepancies()
                setConfirming(null)
            }
        } catch {
            showToast(t('error_generic'), 'error')
        }
    }

    const save = async () => {
        try {
            const res = await fetch(`/api/payroll/${year}/${month}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId: companyId || undefined }),
            })
            const body = await res.json()
            showToast(res.ok ? t('payroll_saved') : (body?.error || t('payroll_save_failed')), res.ok ? 'success' : 'error')
            if (res.ok) load()
        } catch {
            showToast(t('payroll_save_failed'), 'error')
        }
    }

    // Recalculate this month (LATER_CHANGES_PLAN.md §7.1, step 2, PR 425):
    // its days worked out again, then the register read again, which works
    // out the draft payroll from them. Approved meanwhile, the register read
    // again shows it so.
    const recalculate = async () => {
        try {
            const res = await fetch(`/api/payroll/${year}/${month}/recalculate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId: companyId || undefined }),
            })
            const body = await res.json().catch(() => null)
            showToast(res.ok ? t('payroll_recalculated')
                : body?.code === 'PAYROLL_MONTH_LOCKED' ? t('day_recompute_locked')
                : body?.code === 'NO_ATTENDANCE' ? t('payroll_recalculate_no_attendance')
                : t('payroll_recalculate_failed'), res.ok ? 'success' : body?.code === 'PAYROLL_MONTH_LOCKED' ? 'info' : 'error')
            if (res.ok || body?.code === 'PAYROLL_MONTH_LOCKED') load()
        } catch {
            showToast(t('payroll_recalculate_failed'), 'error')
        }
    }

    const approve = async (): Promise<'ok' | 'settle' | 'failed'> => {
        try {
            const res = await fetch(`/api/payroll/${year}/${month}/approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId: companyId || undefined }),
            })
            const body = await res.json()
            if (res.ok) {
                showToast(t('payroll_approved_ok'), 'success')
                load()
                return 'ok'
            }
            // Something came to wait after the register was read, or a day's
            // stored row was out of date: the window stays open and, the register
            // read again, shows what waits (PR 276).
            if (body?.details?.code === 'DAYS_TO_SETTLE') {
                setRefused(body.details.waiting ?? null)
                await load()
                return 'settle'
            }
            // Suspended days nobody decided, found after the register was read:
            // read again, the window lists them (§7.71).
            if (body?.details?.code === 'SUSPENSION_UNDECIDED') {
                await load()
                return 'settle'
            }
            // The refusal names the people it is about, and saying which ones
            // is the difference between a message somebody can act on and one
            // that sends them through a list of fifty.
            const names: string[] = body?.details?.names ?? []
            showToast(
                names.length ? `${body.error} (${names.join(', ')})` : (body?.error || t('payroll_approve_failed')),
                'error',
            )
            return 'failed'
        } catch {
            showToast(t('payroll_approve_failed'), 'error')
            return 'failed'
        }
    }

    const issue = async () => {
        try {
            const res = await fetch(`/api/payroll/${year}/${month}/issue`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId: companyId || undefined }),
            })
            const body = await res.json()
            if (!res.ok) {
                showToast(body?.error || t('payroll_issue_failed'), 'error')
                return
            }
            const { sent, remaining, skipped, failed } = body.data
            showToast(
                remaining > 0
                    ? t('payroll_issue_partial').replace('{n}', String(sent)).replace('{left}', String(remaining))
                    : t('payroll_issue_ok').replace('{n}', String(sent)),
                'success',
            )
            // Reported separately and not folded into the count. A reserved
            // address is never going to be deliverable and a failure will be
            // retried, and a screen that showed only "24 sent" would leave
            // somebody to discover the difference from the person who never
            // got theirs.
            if (skipped?.length) showToast(t('payroll_issue_skipped').replace('{names}', listed(skipped)), 'error')
            if (failed?.length) showToast(t('payroll_issue_failed_some').replace('{names}', listed(failed)), 'error')
            load()
        } catch {
            showToast(t('payroll_issue_failed'), 'error')
        }
    }

    const markPaid = async () => {
        try {
            const res = await fetch(`/api/payroll/${year}/${month}/paid`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ paidAt, companyId: companyId || undefined }),
            })
            const body = await res.json()
            showToast(res.ok ? t('payroll_paid_ok') : (body?.error || t('payroll_paid_failed')), res.ok ? 'success' : 'error')
            if (res.ok) load()
        } catch {
            showToast(t('payroll_paid_failed'), 'error')
        }
    }

    // Why a debt is written off, said in the dialog that does it: kept
    // against the name of whoever did, so a few words at least, as the server
    // asks.
    const [writeOffReason, setWriteOffReason] = useState('')
    const [writeOffMissing, setWriteOffMissing] = useState(false)
    const openWriteOff = (debt: Debt) => {
        setWriteOffReason('')
        setWriteOffMissing(false)
        setConfirming({ kind: 'waive', debt })
    }
    const waive = async (debt: Debt) => {
        if (writeOffReason.trim().length < 3) {
            setWriteOffMissing(true)
            requestAnimationFrame(() => document.querySelector<HTMLElement>('textarea[name="write_off_reason"]')?.focus())
            return
        }
        try {
            const res = await fetch(`/api/debts/${debt.id}/waive`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: writeOffReason.trim() }),
            })
            const body = await res.json().catch(() => null)
            showToast(res.ok ? t('payroll_debt_waived') : (body?.error || t('error_generic')), res.ok ? 'success' : 'error')
            // Refused, it stays open with what was typed, to try again.
            if (res.ok) {
                load()
                setConfirming(null)
            }
        } catch {
            showToast(t('error_generic'), 'error')
        }
    }

    const digits = isRtl ? 'ar-EG' : 'en-GB'
    const count = (n: number) => n.toLocaleString(digits)
    const months = Array.from({ length: 12 }, (_, i) => ({
        value: String(i + 1),
        label: new Date(2000, i).toLocaleString(digits, { month: 'long' }),
    }))
    const years = yearsAround(now.getFullYear(), year).map(y => ({
        value: String(y),
        label: y.toLocaleString(digits, { useGrouping: false }),
    }))

    // A company's date, read as written, in the page's language: "Thursday 26 November".
    const longDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString(digits, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    const register = view?.register
    const isDraft = view?.status === 'DRAFT'
    const canPrepare = can('payroll.prepare')
    // A draft's days, worked out again, where the company has attendance (PR 425).
    const canRecalculate = isDraft && canPrepare && features.has('ATTENDANCE')
    const canApprove = can('payroll.approve')
    // A month's suspended days, once it has begun: whoever saves its draft or approves it.
    const canDecide = isDraft && (canPrepare || canApprove) && (year < now.getFullYear() || (year === now.getFullYear() && month <= now.getMonth() + 1))
    const decided = register?.decidedSuspensions ?? []
    const overLimit = new Set(view?.debtsOver?.people.map(p => p.userId))
    const canIssue = can('payroll.issue_payslips')
    const canMarkPaid = can('payroll.mark_paid')
    const canWaive = can('debts.waive')
    const delivery = view?.delivery
    const today = new Date().toISOString().slice(0, 10)
    const forCompany = companyId ? `&companyId=${encodeURIComponent(companyId)}` : ''

    // Who moved since the draft was saved, and since last month, the unchanged
    // left out; last month's change lists the first few and says how many more.
    const sinceDraft = view?.sinceDraft?.people.filter(p => p.kind !== 'SAME') ?? []
    const varied = view?.variance?.people.filter(p => p.kind !== 'SAME') ?? []
    const when = (iso: string) => new Date(iso).toLocaleString(digits, { dateStyle: 'medium', timeStyle: 'short' })
    // Attendance's dry run: each person on the register it would deduct from or pay.
    const dryRun = view?.attendance && !view.attendance.reachesPayroll
        ? Object.entries(view.attendance.byPerson)
            // What it would add is the overtime and the mission allowance (PR 288).
            .map(([userId, m]) => { const entry = register?.entries.find(e => e.userId === userId); return { userId, name: entry?.name ?? '', nameAr: entry?.nameAr, ...m, deductions: m.lateness + m.earlyLeave + m.absence, additions: m.overtime + (m.missionAllowance ?? 0) } })
            .filter(r => r.name && (r.deductions > 0 || r.additions > 0))
        : []
    const dryAllowance = dryRun.reduce((s, r) => s + (r.missionAllowance ?? 0), 0)

    const totals: Tile[] = register ? [
        { label: t('payroll_payable'), value: money(register.payableMinor) },
        { label: t('payroll_included'), value: count(register.includedCount) },
        ...(register.excludedCount > 0 ? [{ label: t('payroll_excluded'), value: count(register.excludedCount) }] : []),
        ...(register.carriedMinor > 0 ? [{ label: t('payroll_carried'), value: money(register.carriedMinor) }] : []),
    ] : []

    return (
        <Page>
            <PageHeader
                title={(
                    <span className="ui-title-with-badge">
                        {t('payroll_register')}
                        {view && <StatusBadge tone={STATUS_TONE[view.status]}>{t(`payroll_status_${view.status}` as TranslationKey)}</StatusBadge>}
                    </span>
                )}
                // The month, then its payday as a date, moved off a day off, with Change
                // payday beside it for whoever approves payroll, until it's paid (PR 430).
                subtitle={(
                    <>
                        {new Date(year, month - 1).toLocaleString(digits, { month: 'long', year: 'numeric' })}
                        {view?.payday && (
                            <>
                                {'. '}
                                {/* Changed for the month, it says so in the same line, its comma the page's language's. */}
                                {t(view.payday.changed ? 'payroll_payday_line_changed' : 'payroll_payday_line').replace('{date}', longDay(view.payday.date))}
                                {canApprove && view.status !== 'PAID' && view.period && (
                                    <>{' '}<Button size="sm" variant="quiet" onClick={() => setChangingPayday(true)}>{t('payday_change')}</Button></>
                                )}
                            </>
                        )}
                    </>
                )}
                // A draft's: saving it, and approving it, which asks first.
                action={isDraft && (canPrepare || canApprove) && (
                    <>
                        {canRecalculate && (
                            <Button onClick={() => action.run('recalculate', recalculate)} disabled={action.running} busy={action.is('recalculate')}>
                                {t('payroll_recalculate')}
                            </Button>
                        )}
                        {canPrepare && (
                            <Button onClick={() => action.run('save', save)} disabled={action.running} busy={action.is('save')}>
                                {t('payroll_save_draft')}
                            </Button>
                        )}
                        {canApprove && (view?.periodOver === false && view.approvableFrom ? (
                            // Greyed until payroll closes, with the date it may be from (§5.2; PR 430).
                            <>
                                <Button variant="primary" aria-disabled="true" aria-describedby="approve-from">{t('payroll_approve')}</Button>
                                <span id="approve-from" className="ui-hint">{t('payroll_approve_from').replace('{date}', longDay(view.approvableFrom))}</span>
                            </>
                        ) : (
                            <Button variant="primary" onClick={openApprove} disabled={action.running || !register || register.includedCount === 0}>
                                {t('payroll_approve')}
                            </Button>
                        ))}
                    </>
                )}
            />

            {changingPayday && view?.payday && view.period && (
                <ChangePaydayDialog
                    open
                    onClose={() => setChangingPayday(false)}
                    onDone={() => { setChangingPayday(false); load() }}
                    year={year}
                    month={month}
                    companyId={companyId || null}
                    payday={view.payday.date}
                    draft={view.status === 'DRAFT' && !view.nextApproved && !view.endSettled}
                    nextApproved={view.status === 'DRAFT' && !!view.nextApproved}
                    settled={view.status === 'DRAFT' && !view.nextApproved && !!view.endSettled}
                    period={view.period}
                    close={view.settingClose ?? view.period.to}
                />
            )}

            <PeriodBar>
                <Field label={t('payroll_month')}>{p => (
                    <Select {...p} value={String(month)} onChange={e => setPeriod(year, Number(e.target.value))} options={months} />
                )}</Field>
                <Field label={t('payroll_year')}>{p => (
                    <Select {...p} value={String(year)} onChange={e => setPeriod(Number(e.target.value), month)} options={years} />
                )}</Field>
            </PeriodBar>

            {isSuper && !companyId ? (
                <div className="ui-panel"><EmptyState icon={BuildingsIcon} title={t('payroll_pick_company_hint')} /></div>
            ) : error ? (
                <div className="ui-panel">
                    <EmptyState
                        icon={WarningCircleIcon}
                        title={t('payroll_load_failed')}
                        detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void load() }}>{t('try_again')}</Button>}
                    />
                </div>
            ) : !view && (
                <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('payroll_loading')} /></div>
            )}

            {view && !isDraft && <Card><p>{t('payroll_approved_locked')}</p></Card>}

            {/* Sending and paying. Only after approval, and the two halves are
                side by side because they are independent: payslips can go out
                before the transfer clears, or after, and neither waits on the
                other. Each half's button is for whoever may do it. */}
            {view && !isDraft && delivery && (canIssue || canMarkPaid) && (
                <Card title={t('payroll_delivery')}>
                    <p className="ui-card-note">{t('payroll_delivery_msg')}</p>
                    <div className="ui-columns">
                        <section>
                            <h3 className="ui-subsection-title">{t('payroll_issue')}</h3>
                            {delivery.sendable === 0 ? (
                                <p className="ui-card-note">{t('payroll_issue_none')}</p>
                            ) : (
                                <>
                                    <p className="ui-num">
                                        {t('payroll_issue_progress').replace('{sent}', count(delivery.sent)).replace('{total}', count(delivery.sendable))}
                                    </p>
                                    {delivery.unsent === 0 ? (
                                        <p className="ui-card-note">{t('payroll_issue_all_sent')}</p>
                                    ) : canIssue && (
                                        <div className="ui-form-actions">
                                            <Button variant="primary" onClick={() => action.run('issue', issue)} disabled={action.running} busy={action.is('issue')}>
                                                {t('payroll_issue_next').replace('{n}', count(Math.min(delivery.batchSize, delivery.unsent)))}
                                            </Button>
                                        </div>
                                    )}
                                </>
                            )}
                        </section>
                        <section>
                            <h3 className="ui-subsection-title">{t('payroll_mark_paid')}</h3>
                            {delivery.paidAt ? (
                                // Kept as the day picked: the start of it, in UTC.
                                <p>{`${t('payroll_paid_on')} ${dayLabel(delivery.paidAt.slice(0, 10), locale)}`}</p>
                            ) : canMarkPaid ? (
                                <>
                                    {/* A date rather than a switch: a transfer made on the
                                        25th is usually recorded on the 27th, and stamping
                                        the 27th makes the record disagree with the bank. */}
                                    <DatePickerSingle label={t('payroll_paid_date')} hint={t('payroll_paid_date_hint')} value={paidAt} maxDate={today} onChange={setPaidAt} disabled={action.running} />
                                    <div className="ui-form-actions">
                                        <Button onClick={() => setConfirming({ kind: 'paid' })} disabled={action.running}>{t('payroll_mark_paid')}</Button>
                                    </div>
                                </>
                            ) : (
                                <p className="ui-card-note">{t('payroll_not_paid_yet')}</p>
                            )}
                        </section>
                    </div>
                </Card>
            )}

            {/* The register as a file, draft included, once it's stored: the
                filename carries the status, so a draft's can't be taken for an
                approved one's. Beside the totals rather than in the header,
                where it made a third button beside Save draft and Approve. */}
            {register && (
                <Section
                    title={t('payroll_totals')}
                    action={delivery && <SectionLink download href={`/api/payroll/${year}/${month}/export?locale=${locale}${forCompany}`}>{t('payroll_export')}</SectionLink>}
                >
                    <TotalTiles items={totals} />
                </Section>
            )}

            {/* E1: what has moved since the draft on screen was saved, and
                only when something did, because its job is to interrupt:
                approval is irreversible, and the gap between reading a
                register and signing it is where a late adjustment lands
                unnoticed. Above the month-on-month change. */}
            {isDraft && sinceDraft.length > 0 && (
                <Card tone="waiting" title={t('payroll_since_draft')} actions={<strong className="ui-num">{signedMoney(view!.sinceDraft!.deltaMinor)}</strong>}>
                    <p>{t('payroll_since_draft_msg').replace('{when}', view!.draftSavedAt ? when(view!.draftSavedAt) : '—')}</p>
                    <ul className="ui-rows" aria-label={t('payroll_since_draft')}>
                        {sinceDraft.map(p => (
                            // The stored draft has no names, so the computed side
                            // supplies them; a row only the draft had has none,
                            // and says so rather than showing blank, which says
                            // what "Gone" would too.
                            <Row key={p.userId} title={p.name ? named(p) : t('payroll_since_draft_gone')} detail={p.name ? t(`payroll_variance_${p.kind}` as TranslationKey) : undefined} end={<span className="ui-num">{signedMoney(p.deltaMinor)}</span>} />
                        ))}
                    </ul>
                </Card>
            )}

            {/* What moved since last month. Null and zero are different
                answers, so they read differently: one says nothing changed,
                the other that there is nothing to compare against. */}
            {view && (
                <Card title={t('payroll_variance')} actions={view.variance && <strong className="ui-num">{signedMoney(view.variance.deltaMinor)}</strong>}>
                    {!view.variance ? (
                        <p className="ui-card-note">{t('payroll_no_previous')}</p>
                    ) : varied.length === 0 ? (
                        <p className="ui-card-note">{t('payroll_variance_SAME')}</p>
                    ) : (
                        <>
                            <ul className="ui-rows" aria-label={t('payroll_variance')}>
                                {varied.slice(0, VARIANCE_SHOWN).map(p => (
                                    <Row key={p.userId} title={named(p)} detail={t(`payroll_variance_${p.kind}` as TranslationKey)} end={<span className="ui-num">{signedMoney(p.deltaMinor)}</span>} />
                                ))}
                            </ul>
                            {varied.length > VARIANCE_SHOWN && <p className="ui-card-note">{t('payroll_variance_more').replace('{n}', count(varied.length - VARIANCE_SHOWN))}</p>}
                        </>
                    )}
                </Card>
            )}

            {register && register.pendingDecisions.length > 0 && (
                <Card tone="waiting" title={t('payroll_pending_decisions')}>
                    <p>{t('payroll_pending_decisions_msg')}</p>
                    <ul className="ui-rows" aria-label={t('payroll_pending_decisions')}>
                        {register.pendingDecisions.map(p => (
                            <Row key={p.userId} title={named(p)} end={<>
                                {t('payroll_undecided_days').replace('{n}', count(p.undecidedDays))}
                                {canDecide && <Button size="sm" aria-label={t('suspended_days_decide_for').replace('{name}', named(p))}
                                    onClick={() => setDeciding({ userId: p.userId, name: named(p), days: p.undecidedDays, was: null })}>{t('suspended_days_decide')}</Button>}
                            </>} />
                        ))}
                    </ul>
                </Card>
            )}

            {/* What was decided about suspended days, until the month is
                approved: here to be changed, as nothing else can (§7.71). */}
            {isDraft && decided.length > 0 && (
                <Card title={t('suspended_days_title')}>
                    <ul className="ui-rows" aria-label={t('suspended_days_title')}>
                        {decided.map(p => (
                            <Row key={p.userId} title={named(p)} end={<>
                                {[
                                    p.deducted > 0 && t('suspended_days_deducted').replace('{days}', countOf(t, locale, p.deducted, 'days')),
                                    p.paid > 0 && t('suspended_days_paid').replace('{days}', countOf(t, locale, p.paid, 'days')),
                                ].filter(Boolean).join(' · ')}
                                {canDecide && <Button size="sm" aria-label={t('suspended_days_change_for').replace('{name}', named(p))}
                                    onClick={() => setDeciding({ userId: p.userId, name: named(p), days: p.deducted + p.paid, was: p.paid === 0 ? 'DEDUCT' : p.deducted === 0 ? 'PAY' : null })}>{t('suspended_days_change')}</Button>}
                            </>} />
                        ))}
                    </ul>
                </Card>
            )}

            {view && view.refused.length > 0 && (
                <Card tone="problem" title={t('payroll_refused')}>
                    <p>{t('payroll_refused_msg')}</p>
                    <ul className="ui-rows" aria-label={t('payroll_refused')}>
                        {view.refused.map(r => <Row key={r.userId} title={named(r)} detail={r.reason} />)}
                    </ul>
                </Card>
            )}

            {/* Whose debts take more of the month than the company's limit
                (LATER_CHANGES_PLAN.md §7.12): a warning, which nothing waits on.
                Keyed by the register it's about, so no other month's or
                company's opens with this one's dialog. */}
            {register && view?.debtsOver && (
                <DebtsOverLimit key={scope} over={view.debtsOver} entries={register.entries} named={named} money={money} onMoved={() => { void load() }} />
            )}

            {/* What attendance costs this month: on the payslips once it
                reaches payroll; before then, what it would cost each person,
                deducted from nobody (ATTENDANCE_PLAN.md §20). */}
            {view?.attendance && (view.attendance.reachesPayroll ? (
                <Card title={t('attpay_title')}>
                    <p>{view.attendance.from
                        ? t('attpay_register_on').replace('{month}', new Date(`${view.attendance.from}-01T00:00:00Z`).toLocaleDateString(digits, { month: 'long', year: 'numeric', timeZone: 'UTC' }))
                        : t('attpay_register_on_approved')}</p>
                </Card>
            ) : dryRun.length > 0 && (
                <Card title={t('attpay_dry_title')}>
                    <p>{t('attpay_dry_msg')
                        .replace('{deductions}', money(dryRun.reduce((s, r) => s + r.deductions, 0)))
                        .replace('{overtime}', money(dryRun.reduce((s, r) => s + r.overtime, 0)))}</p>
                    {dryAllowance > 0 && <p>{t('attpay_dry_allowance').replace('{amount}', money(dryAllowance))}</p>}
                    <ul className="ui-rows" aria-label={t('attpay_dry_title')}>
                        {dryRun.map(r => (
                            <Row key={r.userId} title={named(r)} end={(
                                <span className="ui-num">
                                    {[r.deductions > 0 ? `−${money(r.deductions)}` : null, r.additions > 0 ? `+${money(r.additions)}` : null].filter(Boolean).join(' · ')}
                                </span>
                            )} />
                        ))}
                    </ul>
                </Card>
            ))}

            {/* Attendance changed after its month's payroll was approved
                (ATTENDANCE_PLAN.md §12.3): whenever any is open, whatever the
                switch says now. A page at a time, and every one shown: each is
                money owed. */}
            {discrepancies.length > 0 && (
                <Card tone="waiting" title={`${t('attpay_changed_title')} (${count(discrepanciesOpen)})`}>
                    <p>{t('attpay_changed_msg')}</p>
                    <ul className="ui-rows" aria-label={t('attpay_changed_title')}>
                        {discrepancies.map(d => (
                            <Row
                                key={d.id}
                                title={<>{dayLabel(d.date, locale)} · <bdi>{named(d)}</bdi></>}
                                // The arrow points the way the page reads.
                                detail={`${t(`audit_value_${d.paidStatus}` as TranslationKey)} ${isRtl ? '←' : '→'} ${d.nowStatus ? t(`audit_value_${d.nowStatus}` as TranslationKey) : '—'}`}
                                // How much of the difference is mission allowance (PR 289): a rest day inside a
                                // mission changes in nothing else, so its row would otherwise not say why it's here.
                                note={d.allowanceMinor ? t(d.allowanceMinor > 0 ? 'attpay_changed_allowance_more' : 'attpay_changed_allowance_less').replace('{amount}', money(Math.abs(d.allowanceMinor))) : undefined}
                                end={<>
                                    <span className="ui-num">
                                        {d.differenceMinor > 0 ? t('attpay_owed_to').replace('{amount}', money(d.differenceMinor)) : t('attpay_owed_by').replace('{amount}', money(-d.differenceMinor))}
                                    </span>
                                    {/* Named for its row, so a screen reader tells one from the next. */}
                                    {canPrepare && <Button size="sm" aria-label={t('attpay_resolve_for').replace('{what}', `${dayLabel(d.date, locale)} · ${named(d)}`)} onClick={() => openResolve(d)}>{t('attpay_resolve')}</Button>}
                                </>}
                            />
                        ))}
                    </ul>
                    {moreDiscrepancies && (
                        <div className="ui-form-actions">
                            <Button variant="quiet" onClick={() => setDiscrepancyPageCount(discrepancyPageCount + 1)}>{t('attpay_show_more')}</Button>
                        </div>
                    )}
                </Card>
            )}

            {/* Everyone on the register, below what needs a decision: a long
                list of names is where a warning goes to be scrolled past. Each
                name opens that person's pay, line by line. */}
            {register && (
                <Card title={t('payroll_people')}>
                    {register.entries.length === 0 ? (
                        <p className="ui-card-note">{t('payroll_empty')}</p>
                    ) : (
                        <ul className="ui-rows" aria-label={t('payroll_people')}>
                            {register.entries.map(entry => {
                                // G5: the document existed at a URL nothing
                                // linked to. Only once a draft is saved: a
                                // computed row never stored has no payslip, and
                                // a link to one that doesn't exist is worse than
                                // none. An excluded person isn't paid.
                                const payslipId = view?.payslipIds?.[entry.userId] && !entry.excluded ? view.payslipIds[entry.userId] : null
                                return (
                                    <DisclosureRow
                                        key={entry.userId}
                                        open={open === entry.userId}
                                        onToggle={() => setOpen(open === entry.userId ? null : entry.userId)}
                                        // Excluded says so in words, with why,
                                        // rather than fading the row out.
                                        title={<>{named(entry)}{entry.excluded && <StatusBadge tone="neutral">{t('payroll_excluded')}</StatusBadge>}{overLimit.has(entry.userId) && <StatusBadge tone="waiting">{t('payroll_debts_over_badge')}</StatusBadge>}</>}
                                        detail={[
                                            t('payroll_days_paid_n').replace('{n}', count(entry.daysPaid)),
                                            entry.undecidedDays > 0 ? t('payroll_undecided_days').replace('{n}', count(entry.undecidedDays)) : null,
                                            entry.excluded ? entry.exclusionReason : null,
                                        ].filter(Boolean).join(' · ')}
                                        end={<>
                                            {payslipId && (
                                                <Link className="ui-row-link" aria-label={t('payroll_payslip_for').replace('{name}', named(entry))} href={`/dashboard/documents/payslip/${payslipId}`}>
                                                    {t('payroll_view_payslip')}
                                                </Link>
                                            )}
                                            <strong className="ui-num">{money(entry.totals.netMinor)}</strong>
                                            {entry.totals.carriedMinor > 0 && (
                                                <span className="ui-row-carried">{t('payroll_carried_amount').replace('{amount}', money(entry.totals.carriedMinor))}</span>
                                            )}
                                        </>}
                                        label={t('payroll_lines_of').replace('{name}', named(entry))}
                                        lines={entry.lines.map(line => ({
                                            label: payslipLineLabel(line, t, locale),
                                            // A deduction's sign as every other amount's on the page.
                                            value: line.kind === 'DEDUCTION' ? signedMoney(-line.amountMinor) : money(line.amountMinor),
                                        }))}
                                    />
                                )
                            })}
                        </ul>
                    )}
                </Card>
            )}

            {deciding && (
                <SuspendedDaysDialog key={deciding.userId} person={deciding} year={year} month={month} companyId={companyId || null}
                    onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); void load() }} />
            )}
            {/* Marking a difference settled says how, for the record. */}
            <Dialog
                open={confirming?.kind === 'resolve'}
                onClose={closeConfirm}
                title={t('attpay_resolve')}
                actions={<>
                    <Button onClick={closeConfirm} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="primary" onClick={() => { if (confirming?.kind === 'resolve') void action.run('resolve', () => resolve(confirming.discrepancy)) }} disabled={action.running} busy={action.is('resolve')}>
                        {t('attpay_resolve')}
                    </Button>
                </>}
            >
                {confirming?.kind === 'resolve' && (
                    <p>
                        {dayLabel(confirming.discrepancy.date, locale)} · <bdi>{named(confirming.discrepancy)}</bdi>
                    </p>
                )}
                <Field label={t('attpay_resolution')} hint={t('attpay_resolve_hint')} error={resolutionMissing ? t('attpay_resolution_required') : undefined}>{p => (
                    <TextArea {...p} name="resolution" dir="auto" maxLength={500} value={resolution} disabled={action.running}
                        onChange={e => { setResolution(e.target.value); setResolutionMissing(false) }} />
                )}</Field>
            </Dialog>
            {/* Approving and marking paid can't be undone, so each asks first,
                and stays open while it works: the code a high-risk action asks
                for comes up over it. */}
            {/* While anything of the month waits for a decision, it says so in
                place of asking, each kind opening where it's decided, and Close in
                place of Approve (LATER_CHANGES_PLAN.md §7.85; ATTENDANCE_PLAN.md §6.9,
                PR 276). Scans with no employee are a warning, which stops nothing. */}
            <Dialog
                open={confirming?.kind === 'approve'}
                onClose={closeConfirm}
                title={t(waits ? 'payroll_settle_title' : 'payroll_approve_title')}
                actions={waits ? <Button onClick={closeConfirm}>{t('close')}</Button> : <>
                    <Button onClick={closeConfirm} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="primary" onClick={() => action.run('approve', async () => { if ((await approve()) !== 'settle') setConfirming(null) })} disabled={action.running} busy={action.is('approve')}>
                        {t('payroll_approve')}
                    </Button>
                </>}
            >
                {waits ? (
                    <WaitingDecisions settle={settle} suspended={suspended} year={year} month={month}
                        onDecide={canDecide ? p => { setConfirming(null); setDeciding({ userId: p.userId, name: named(p), days: p.undecidedDays, was: null }) } : undefined} />
                ) : <>
                    <p>{t('payroll_approve_msg')}</p>
                    <ApproveWarnings settle={settle} />
                </>}
            </Dialog>
            <Dialog
                open={confirming?.kind === 'paid'}
                onClose={closeConfirm}
                title={t('payroll_mark_paid_title')}
                actions={<>
                    <Button onClick={closeConfirm} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="primary" onClick={() => action.run('paid', async () => { await markPaid(); setConfirming(null) })} disabled={action.running} busy={action.is('paid')}>
                        {t('payroll_mark_paid')}
                    </Button>
                </>}
            >
                <p>{t('payroll_mark_paid_msg')}</p>
                <Details items={[{ label: t('payroll_paid_date'), value: dayLabel(paidAt, locale) }]} />
            </Dialog>
            {/* Writing off a debt can't be undone either, and records why. */}
            <Dialog
                open={confirming?.kind === 'waive'}
                onClose={closeConfirm}
                title={confirming?.kind === 'waive' ? t('payroll_debt_waive_title').replace('{name}', named(confirming.debt)) : ''}
                actions={<>
                    <Button onClick={closeConfirm} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="danger" onClick={() => { if (confirming?.kind === 'waive') void action.run('waive', () => waive(confirming.debt)) }} disabled={action.running} busy={action.is('waive')}>
                        {t('payroll_debt_waive')}
                    </Button>
                </>}
            >
                <p>{t('payroll_debt_waive_msg')}</p>
                {confirming?.kind === 'waive' && (
                    <Details items={[{ label: t('payroll_debt_still_owed'), value: <span className="ui-num">{money(Math.round(confirming.debt.amount * 100))}</span> }]} />
                )}
                <Field label={t('payroll_debt_waive_reason_label')} error={writeOffMissing ? t('payroll_debt_waive_needs_reason') : undefined}>{p => (
                    <TextArea {...p} name="write_off_reason" dir="auto" maxLength={500} value={writeOffReason} disabled={action.running}
                        onChange={e => { setWriteOffReason(e.target.value); setWriteOffMissing(false) }} />
                )}</Field>
            </Dialog>

            {/* What people owe the company, soonest due first. */}
            {view && (
                <Card title={t('payroll_debts')}>
                    <p className="ui-card-note">{t('payroll_debts_msg')}</p>
                    {view.debts.length === 0 ? (
                        <p className="ui-card-note">{t('payroll_no_debts')}</p>
                    ) : (
                        <ul className="ui-rows" aria-label={t('payroll_debts')}>
                            {view.debts.map(d => (
                                <Row
                                    key={d.id}
                                    title={named(d)}
                                    // What's been recovered only where some has:
                                    // on a debt nothing has been taken from, the
                                    // original is what's left, and saying it
                                    // twice is noise.
                                    detail={[
                                        t('payroll_debt_due').replace('{date}', dayLabel(d.dueDay, locale)),
                                        d.recoveredAmount > 0 && t('payroll_debt_recovered')
                                            .replace('{paid}', money(Math.round(d.recoveredAmount * 100)))
                                            .replace('{total}', money(Math.round(d.originalAmount * 100))),
                                    ].filter(Boolean).join(' · ')}
                                    end={<>
                                        <span className="ui-num">{money(Math.round(d.amount * 100))}</span>
                                        {/* Named for its person, so a screen reader tells one row's from the next. */}
                                        {canWaive && (
                                            <Button size="sm" aria-label={t('payroll_debt_waive_title').replace('{name}', named(d))} onClick={() => openWriteOff(d)} disabled={action.running}>
                                                {t('payroll_debt_waive')}
                                            </Button>
                                        )}
                                    </>}
                                />
                            ))}
                        </ul>
                    )}
                </Card>
            )}
        </Page>
    )
}
