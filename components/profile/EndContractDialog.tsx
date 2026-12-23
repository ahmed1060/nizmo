'use client'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { focusFirstWrong } from '@/components/attendance-calendar/focus'
import DatePickerSingle from '@/components/DatePickerSingle'
import { Button, Choice, Dialog, DialogActions, DocGroup, DocLine, DocNote, DocTotal, Field, TextArea } from '@/components/ui'
import { apiErrorText } from '@/lib/api-error-text'
import { accessEndsNow, dayLabel, endContractRefusal, handoffRefusal, lastDayErrors, TEAM_LEADERS, undecidedDays, type Ending, type Settlement } from '@/lib/end-contract'
import { countOf } from '@/lib/plural'
import { fetcher, fetchRetrying } from '@/lib/swr-fetcher'
import { payslipLineLabel, settlementAdjustmentLabel } from '@/lib/payslip-line-label'
import { END_WAYS, endCheck, type EndWay } from '@/lib/salary-advance-repay'
import type { TranslationKey } from '@/lib/translations'
import { TeamHandOffDialog, type Leader, type Person } from './TeamHandOffDialog'

/** What it's worked out for: the date, and what's picked for their salary advances, if anything yet. */
const keyOf = (lastWorkingDay: string, advances: EndWay | '') => `${lastWorkingDay}|${advances}`

/** What the dialog has for a date: what ending would record, why it can't be worked out, or that it didn't load. */
type Shown =
    | { for: string; settlement: Ending; undecided: number }
    | { for: string; refused: TranslationKey }
    | { for: string; failed: true }

/** A text with {name} in it, the name kept whole in either direction. */
function Named({ text, name }: { text: string; name: string }) {
    const [before, after] = text.split('{name}')
    return <>{before}<bdi>{name}</bdi>{after}</>
}

/**
 * Ending someone's contract, with the settlement shown before it happens, or
 * reinstating one that was ended (a person's profile, part 5, PR 195): the
 * building blocks' dialog, as a form, under their name.
 *
 * The settlement is the reason this is a dialog of its own rather than a
 * status on the form. The same leaving date is money owed to them or money
 * owed back by them, depending on whether the month's salary had gone out,
 * and whoever picks the date sees which before they commit, not on a
 * statement a fortnight later. It's worked out again for each date, by the
 * same calculation that records it, and End contract waits for the date's
 * own: the figure confirmed is the figure recorded.
 *
 * What's wrong is said under the date where it's about it, above the buttons
 * otherwise, in the reader's language. A leader with a team is asked where it
 * goes first, in the hand-off, and the contract ends with the answer.
 *
 * Where the company's package has no Payroll, ending records no settlement,
 * so there's none to show: what they still hold of a cash advance, which
 * stays on it, is said in its place (DESIGN.md §5.5, Dialog).
 */
export function EndContractDialog({ userId, name, status, leadsATeam = false, settles = true, today, onClose, onDone }: {
    userId: string
    name: string
    /** ARCHIVED reinstates instead. */
    status: string
    /** They're a Team Leader, so a team may be theirs to hand over. */
    leadsATeam?: boolean
    /**
     * Whether ending it records a settlement: the company's package has
     * Payroll. Until the date's answer says, which then decides.
     */
    settles?: boolean
    /** Today in the company's calendar: the leaving date offered first, and what's past. */
    today: string
    onClose: () => void
    onDone: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const money = (n: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
    const ending = status !== 'ARCHIVED'
    const form = useRef<HTMLFormElement>(null)
    const [lastWorkingDay, setLastWorkingDay] = useState(today)
    // What happens to what's left of their salary advances (LATER_CHANGES_PLAN.md §7.5, step 5b): none picked until one is.
    const [advances, setAdvances] = useState<EndWay | ''>('')
    const [reason, setReason] = useState('')
    const [shown, setShown] = useState<Shown | null>(null)
    // Asked for again, after a settlement that didn't load.
    const [attempt, setAttempt] = useState(0)
    const [errors, setErrors] = useState<{ lastWorkingDay?: string; salaryAdvances?: string }>({})
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    // Set when the server says they still lead a team: who's in it, for the hand-off to ask about.
    const [handoff, setHandoff] = useState<Person[] | null>(null)
    // Who could take them, asked for as it opens for a Team Leader, so they're
    // there when the question comes, and the picker has the focus; for anyone
    // else only if it comes. After its three tries, a picker left with only
    // Leave them unassigned.
    const { data: leadersAnswer, error: leadersError } = useSWR(handoff || leadsATeam ? TEAM_LEADERS : null, fetcher)
    const leaders: Leader[] | null = leadersError ? [] : leadersAnswer ? (leadersAnswer?.data?.data ?? []) : null

    useEffect(() => {
        if (!ending || !lastWorkingDay) return
        let cancelled = false
        // Debounced: a date typed in changes as each part is, and each would
        // be a settlement worked out.
        const key = keyOf(lastWorkingDay, advances)
        const timer = setTimeout(async () => {
            try {
                // Worked out for what's picked for their salary advances too, so the figures are the ones recorded.
                const res = await fetchRetrying(`/api/users/${encodeURIComponent(userId)}/employment?lastWorkingDay=${encodeURIComponent(lastWorkingDay)}${advances ? `&salaryAdvances=${advances}` : ''}`)
                const body = await res.json().catch(() => null)
                if (cancelled) return
                if (res.ok) {
                    setShown({ for: key, settlement: body.data.preview, undecided: undecidedDays(body.data.timeline) })
                    return
                }
                // About the date, such as a month they had no salary in: said under it.
                const refused = endContractRefusal(body)
                setShown(refused && refused !== 'quiet' && refused.field === 'lastWorkingDay' ? { for: key, refused: refused.key } : { for: key, failed: true })
            } catch {
                if (!cancelled) setShown({ for: key, failed: true })
            }
        }, 350)
        return () => { cancelled = true; clearTimeout(timer) }
    }, [userId, lastWorkingDay, advances, ending, attempt])

    // What's on screen is the date's own: worked out for it, not for the one
    // before. Until it is, End contract waits.
    const current = shown?.for === keyOf(lastWorkingDay, advances) ? shown : null
    const loading = ending && !!lastWorkingDay && !current
    // Nor once it didn't load: what it said, and Try again, are above it.
    const unavailable = !!current && 'failed' in current
    // The last one worked out stays while the next is, so the dialog doesn't jump.
    const settled = shown && 'settlement' in shown ? shown : null
    const preview = settled?.settlement ?? null
    const expensesWaiting = (preview?.waitingExpenses ?? 0) > 0
    // A statement, as the date's answer has it; the package's until one is in.
    const statement = preview ? preview.settles : settles
    const refusedDate = current && 'refused' in current ? t(current.refused) : undefined
    // What's left of their salary advances being paid back, asked about where there's any (§7.5, step 5b).
    const advancesLeft = preview?.settles ? (preview.salaryAdvances?.left ?? 0) : 0
    // What its payroll deductions come to as they're shown (§7.12, step 9c).
    const deductionsShown = preview?.settles ? (preview.payrollDeductions ?? []).reduce((sum, l) => sum + l.amount, 0) : 0
    // The month's bonuses less its deductions, as shown (§7.47).
    const adjustmentsShown = preview?.settles ? Math.round((preview.adjustments ?? []).reduce((sum, a) => sum + (a.type === 'BONUS' ? a.amount : -a.amount), 0) * 100) / 100 : 0
    const retry = () => { setShown(null); setAttempt(n => n + 1) }
    // Refused as unanswered, for one approved while it was open: the question
    // shows once the settlement is worked out again, and has the focus, as it
    // has when nothing's picked (Codex review on PR 455).
    const focusAdvances = useRef(false)
    useEffect(() => {
        if (!focusAdvances.current || advancesLeft === 0) return
        focusAdvances.current = false
        form.current?.querySelector<HTMLElement>('input[name="salary-advances"]')?.focus()
    }, [advancesLeft])

    /**
     * Ends the contract, or reinstates it. `reassignTo` is the hand-off's
     * answer: left out on the first attempt, so the server can ask, then an id
     * to move the team or null to leave them unassigned. Hands back why the
     * leader picked can't take them, for the hand-off to say under the leader.
     */
    const send = async (reassignTo?: string | null): Promise<string | null> => {
        setBusy(true)
        setError(null)
        try {
            const res = await fetch(`/api/users/${encodeURIComponent(userId)}/employment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(ending ? {
                    action: 'END_CONTRACT',
                    lastWorkingDay,
                    reason: reason.trim() || undefined,
                    ...(advances && { salaryAdvances: advances }),
                    // What's left of them as it's shown, so it's ended with the figures checked (Codex review on PR 455).
                    salaryAdvancesLeft: advancesLeft,
                    // And its payroll deductions, so it's ended with the figures shown (§7.12, step 9c).
                    payrollDeductionsShown: deductionsShown,
                    // And its bonuses and deductions (§7.47).
                    adjustmentsShown,
                    // And the days it pays, suspended days taken out of pay left out (§7.71).
                    ...(preview?.settles && { daysWorkedShown: preview.daysWorked }),
                    ...(preview?.settles && { expenseSnapshot: preview.expenseSnapshot, custodyOwedShown: preview.custodyOwed ?? 0 }),
                    ...(reassignTo !== undefined && { reassignReportsTo: reassignTo }),
                } : { action: 'REINSTATE' }),
            })
            const text = await res.text()
            let answer: { code?: string; data?: { archivedNow?: boolean }; details?: { reports?: unknown } } | null = null
            try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
            if (res.ok) {
                // Said, as a contract ending later changes nothing on their details yet.
                showToast(!ending ? t('reinstate_done')
                    : answer?.data?.archivedNow ? t('end_contract_ended')
                        : t('end_contract_recorded').replace('{date}', dayLabel(lastWorkingDay, locale)), 'success')
                onDone()
                onClose()
                return null
            }
            // Not an error to report: a question to ask. The refusal names who
            // still reports to them.
            const reports = answer?.details?.reports
            if (Array.isArray(reports) && reports.length > 0) {
                setHandoff(reports as Person[])
                return null
            }
            const handedOff = reassignTo !== undefined ? handoffRefusal(answer) : null
            if (handedOff) return t(handedOff)
            setHandoff(null)
            const refused = endContractRefusal(answer)
            if (refused === 'quiet') return null
            // Worked out again, so End contract waits for the figures to check (Codex review on PR 430), and asks
            // what it's to ask, about one approved meanwhile (Codex review on PR 455).
            if (refused?.reload) retry()
            if (refused?.field) {
                setErrors({ [refused.field]: t(refused.key) })
                if (refused.field === 'salaryAdvances') focusAdvances.current = true
                else focusFirstWrong(form.current)
            } else if (refused) {
                setError(t(refused.key))
            } else {
                setError(apiErrorText(text, t('error_generic')))
            }
            return null
        } catch {
            setHandoff(null)
            setError(t('error_generic'))
            return null
        } finally {
            setBusy(false)
        }
    }

    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (busy) return
        if (ending) {
            const wrong = lastDayErrors({ lastWorkingDay })
            if (wrong.lastWorkingDay) {
                setErrors({ lastWorkingDay: t(wrong.lastWorkingDay) })
                focusFirstWrong(form.current)
                return
            }
            // Ended only as it's worked out for the date on the form.
            if (!current || !('settlement' in current) || expensesWaiting) {
                if (refusedDate) focusFirstWrong(form.current)
                return
            }
            // And with what happens to what's left of their salary advances picked.
            const missing = advancesLeft > 0 ? endCheck(advances) : null
            if (missing) {
                setErrors({ salaryAdvances: t(missing) })
                requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('input[name="salary-advances"]')?.focus())
                return
            }
        }
        void send()
    }

    const cancel = () => { if (!busy) onClose() }

    return (
        <>
            <Dialog open onClose={cancel} title={<Named text={t(ending ? 'end_contract_title' : 'reinstate_title')} name={name} />}>
                <form ref={form} className="ui-form" noValidate onSubmit={submit}>
                    {ending ? (
                        <>
                            <DatePickerSingle name="lastWorkingDay" label={t('last_working_day')} hint={t('last_working_day_hint')} error={errors.lastWorkingDay ?? refusedDate}
                                value={lastWorkingDay} disabled={busy} onChange={day => { setLastWorkingDay(day); setErrors({}); setError(null) }} />
                            {lastWorkingDay && !refusedDate && (statement
                                ? <SettlementPreview
                                    settlement={preview?.settles ? preview : null}
                                    undecided={settled?.undecided ?? 0}
                                    stale={!!settled && settled.for !== keyOf(lastWorkingDay, advances)}
                                    failed={unavailable}
                                    onRetry={retry}
                                />
                                : <WithoutSettlement
                                    held={preview && !preview.settles ? preview.cashAdvanceHeld : null}
                                    stale={!!settled && settled.for !== keyOf(lastWorkingDay, advances)}
                                    failed={unavailable}
                                    onRetry={retry}
                                />)}
                            {expensesWaiting && <DocNote tone="waiting">
                                {t('end_contract_expenses_waiting')}{' '}
                                <Button type="button" size="sm" onClick={retry}>{t('try_again')}</Button>
                            </DocNote>}
                            {advancesLeft > 0 && !refusedDate && (
                                <div className="ui-form">
                                    <p className="ui-prose">{t('end_contract_advances_left').replace('{amount}', money(advancesLeft))}</p>
                                    <Choice legend={t('end_contract_advances_legend')} name="salary-advances" value={advances}
                                        onChange={v => { setAdvances(v as EndWay); setErrors(e => ({ ...e, salaryAdvances: undefined })); setError(null) }}
                                        warning={errors.salaryAdvances}
                                        hint={advances ? t(`end_contract_advances_${advances}_hint`) : undefined}
                                        options={END_WAYS.map(w => ({ value: w, label: t(`end_contract_advances_${w}`) }))} />
                                </div>
                            )}
                            <Field label={t('end_contract_reason')}>{p => (
                                <TextArea {...p} name="reason" dir="auto" rows={2} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
                            )}</Field>
                            {lastWorkingDay && <p className="ui-hint">{t(accessEndsNow(lastWorkingDay, today) ? 'end_contract_effective_now' : 'end_contract_effective_later')}</p>}
                        </>
                    ) : (
                        <p>{t('reinstate_msg')}</p>
                    )}
                    {error && <p className="ui-error" role="alert">{error}</p>}
                    <DialogActions>
                        <Button onClick={cancel} disabled={busy}>{t('cancel')}</Button>
                        {ending
                            ? <Button type="submit" variant="danger" busy={busy} disabled={loading || unavailable || expensesWaiting}>{t('end_contract_confirm')}</Button>
                            : <Button type="submit" variant="primary" busy={busy}>{t('reinstate')}</Button>}
                    </DialogActions>
                </form>
            </Dialog>
            {handoff && (
                <TeamHandOffDialog
                    leaderId={userId}
                    leaderName={name}
                    reports={handoff}
                    leaders={leaders}
                    onCancel={() => setHandoff(null)}
                    onConfirm={reassignTo => send(reassignTo)}
                />
            )}
        </>
    )
}

/**
 * Where the company's package has no Payroll (DESIGN.md §5.5, Dialog): no
 * statement, since ending records none. What they still hold of a cash
 * advance stays on it, on the Cash advances tab, until its return is
 * recorded, and is said where the statement would be, as one waiting on
 * someone. Nothing at all when they hold none.
 */
export function WithoutSettlement({ held, stale = false, failed = false, onRetry }: {
    /** What they still hold of a cash advance; null until it's worked out. */
    held: number | null
    /** Worked out for the date before, while the date picked's is. */
    stale?: boolean
    /** It didn't load, after its three tries. */
    failed?: boolean
    onRetry?: () => void
}) {
    const { t, locale } = useLanguage()
    const money = (n: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)

    let content
    if (failed) {
        content = <>
            <p className="ui-error">{t('end_contract_check_failed')}</p>
            <Button size="sm" onClick={onRetry}>{t('try_again')}</Button>
        </>
    } else if (held === null) {
        content = <p className="ui-hint">{t('loading')}</p>
    } else if (held > 0) {
        content = <DocNote tone="waiting">{t('end_contract_advance_stays').replace('{amount}', money(held))}</DocNote>
    } else {
        return null
    }
    // Said to screen readers as it comes, as the statement is.
    return <div className="ui-settlement" aria-live="polite" aria-busy={stale || undefined}>{content}</div>
}

/**
 * The settlement ending on a date would record, with the statement's own
 * lines, totals and notes (DESIGN.md §5.5, Document), as the statement will
 * have them once it's issued: what was paid taken off, the debts they owe
 * taken from what they're paid, who owes whom in the colour of what it means
 * for them, and where the figure for what was paid comes from. With the days
 * nobody has ruled on, treated as paid until somebody does.
 */
export function SettlementPreview({ settlement, undecided = 0, stale = false, failed = false, onRetry }: {
    settlement: Settlement | null
    undecided?: number
    /** Worked out for the date before, while the date picked's is. */
    stale?: boolean
    /** It didn't load, after its three tries. */
    failed?: boolean
    onRetry?: () => void
}) {
    const { t, locale } = useLanguage()
    const id = useId()
    // The sign is said in words (who owes whom), so the figure is shown without one.
    const money = (n: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n))
    const count = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')

    let content
    if (failed) {
        content = <>
            <p className="ui-error">{t('end_contract_preview_failed')}</p>
            <Button size="sm" onClick={onRetry}>{t('try_again')}</Button>
        </>
    } else if (!settlement) {
        content = <p className="ui-hint">{t('loading')}</p>
    } else {
        const held = settlement.cashAdvanceHeld ?? 0
        const remains = settlement.debtsOutstanding - settlement.debtRecovered
        // What it takes of their salary advances, as picked, and what stays owed on them (§7.5, step 5b).
        const advancesTaken = settlement.salaryAdvances?.taken ?? 0
        const advancesOwed = settlement.salaryAdvances?.way ? settlement.salaryAdvances.owed : 0
        // Chosen from the sign, in one place, so the words and the figure can't disagree.
        const verdict = {
            COMPANY_OWES: { text: t('settlement_company_owes'), tone: 'good' as const },
            PERSON_OWES: { text: t('settlement_person_owes'), tone: 'problem' as const },
            SETTLED: { text: t('settlement_settled'), tone: 'neutral' as const },
        }[settlement.direction]
        content = <>
            <DocGroup>
                <DocLine label={t('settlement_days_worked')} amount={count(settlement.daysWorked)} />
                <DocLine label={t('settlement_earned')} amount={money(settlement.earned)} />
                {/* No minus sign on nothing, as the statement has it. */}
                <DocLine label={t('settlement_paid')} amount={money(settlement.paid)} minus={settlement.paid !== 0} />
                {/* The days after the leaving month's payroll closed, which that month doesn't count (LATER_CHANGES_PLAN.md §7.10, PR 430). */}
                {!!settlement.attendance && <DocLine label={t('doc_attendance_after_close')} amount={money(Math.abs(settlement.attendance))} minus={settlement.attendance < 0} />}
                {/* The month's bonuses and deductions, as its payslip would take them (LATER_CHANGES_PLAN.md §7.47). */}
                {(settlement.adjustments ?? []).map((a, i) => <DocLine key={`adj-${i}`} label={settlementAdjustmentLabel(a, t, locale)} amount={money(a.amount)} minus={a.type === 'DEDUCTION'} />)}
                {/* What that month's payslip already carried as a debt, given back so it isn't owed twice (§7.48). */}
                {!!settlement.carried && <DocLine label={t('settlement_carried')} amount={money(settlement.carried)} />}
                {/* Their payroll deductions, by the days worked, named as on a payslip (§7.12, step 9c). */}
                {(settlement.payrollDeductions ?? []).map((l, i) => <DocLine key={i} label={payslipLineLabel(l, t, locale)} amount={money(l.amount)} minus />)}
                {!!settlement.expenseReimbursement && <DocLine label={t('settlement_expense_reimbursement')} amount={money(settlement.expenseReimbursement)} />}
                {/* Custody the company owes them, paid with it (LATER_CHANGES_PLAN.md §7.42). */}
                {!!settlement.custodyOwed && <DocLine label={t('settlement_custody_owed')} amount={money(settlement.custodyOwed)} />}
                <DocTotal label={t('settlement_net')} amount={money(settlement.net)} />
            </DocGroup>
            {/* What can't be taken out of the settlement stays a debt, said
                before the contract ends, not found on the statement after. */}
            {(settlement.debtsOutstanding > 0 || advancesTaken > 0) && (
                <DocGroup>
                    {/* Their cash advance, said before it becomes a debt (CLIENTS_PLAN.md §7.3). */}
                    {held > 0 && <p className="ui-hint">{t('settlement_advance_to_debt').replace('{amount}', money(held))}</p>}
                    {settlement.debtsOutstanding > 0 && <DocLine label={t('settlement_debt_recovered')} amount={money(settlement.debtRecovered)} minus={settlement.debtRecovered !== 0} />}
                    {/* After the debts, as picked (§7.5, step 5b). */}
                    {advancesTaken > 0 && <DocLine label={t('settlement_salary_advances')} amount={money(advancesTaken)} minus />}
                    <DocTotal label={t('settlement_payable')} amount={money(settlement.payable)} />
                </DocGroup>
            )}
            {remains > 0 && <DocNote tone="waiting">{t('settlement_debt_remains').replace('{amount}', money(remains))}</DocNote>}
            {advancesOwed > 0 && <DocNote tone="waiting">{t('settlement_advances_owed').replace('{amount}', money(advancesOwed))}</DocNote>}
            <DocNote tone={verdict.tone}>{verdict.text}</DocNote>
            {/* Said only when it's true. A month whose payroll isn't paid yet
                is the one to act on, so it isn't a quiet line as the other two. */}
            {settlement.paidSource === 'RUN_NOT_PAID'
                ? <DocNote tone="waiting">{t('settlement_run_not_paid')}</DocNote>
                : <p className="ui-hint">{t(settlement.paidSource === 'OWNER' ? 'settlement_owner_month' : settlement.paidSource === 'PAYSLIP' ? 'settlement_paid_from_payslip' : 'settlement_provisional')}</p>}
            {undecided > 0 && <DocNote tone="waiting">{t('end_contract_undecided').replace('{days}', countOf(t, locale, undecided, 'days'))}</DocNote>}
        </>
    }

    // Said to screen readers as it changes: once it's in, not while the last
    // date's figures stand in for the next.
    return (
        <section className="ui-settlement" aria-labelledby={id} aria-live="polite" aria-busy={stale || undefined}>
            <h3 id={id} className="ui-settlement-title">{t('settlement_preview')}</h3>
            {content}
        </section>
    )
}
