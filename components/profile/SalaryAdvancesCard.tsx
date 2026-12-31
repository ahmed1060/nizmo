'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Button, Card, Choice, Details, Dialog, DialogActions, Field, Select, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { useBusyAction } from '@/lib/useBusyAction'
import { fetcher } from '@/lib/swr-fetcher'
import { dayLabel } from '@/lib/end-contract'
import { countOf } from '@/lib/plural'
import { moneyText, payrollMonthKey } from '@/lib/salary-advance'
import { payrollMonthName } from '@/lib/salary-advance-words'
import { SETTLE_WAYS, settleCheck, type AdvanceBalance, type SettleWay } from '@/lib/salary-advance-repay'

/**
 * A person's salary advances (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance), on their profile under Payroll
 * deductions, where their salary is (lib/profile-access.ts). Each approved
 * one, with what's paid back, what's left and the next installment; there
 * only while they have one. Waiting ones are on the Requests page alone.
 *
 * For whoever may manage them (step 5a, PR 454; DESIGN.md §5.5, Managing a
 * salary advance), each one being paid back can be settled early and have its
 * next installment moved, each checked again by the server.
 *
 * At a contract's end (step 5b; DESIGN.md §5.5, A salary advance at a
 * contract's end), what the final settlement took of it, and, owed once their
 * contract has ended, that it is, in place of the next installment: no payroll
 * takes it, so it's marked received, and isn't moved.
 */
export default function SalaryAdvancesCard({ userId }: { userId: string }) {
    const { t } = useLanguage()
    const { data, error, isValidating, mutate } = useSWR(`/api/users/${encodeURIComponent(userId)}/salary-advances`, fetcher)
    const advances: AdvanceBalance[] | null = data?.data?.advances ?? null
    const manage: boolean = data?.data?.manage === true

    if (!advances) {
        // Nothing's shown until there's something to say, as Payroll deductions' card.
        if (!error) return null
        return (
            <Card title={t('salary_advances_title')}>
                <p className="ui-card-note" role="status">{t('salary_advance_balance_load_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
            </Card>
        )
    }
    if (advances.length === 0) return null
    return (
        <Card title={t('salary_advances_title')}>
            {advances.map(a => <Advance key={a.id} advance={a} manage={manage} reload={() => { void mutate() }} />)}
        </Card>
    )
}

type Open = 'settle' | 'move' | null

function Advance({ advance: a, manage, reload }: { advance: AdvanceBalance; manage: boolean; reload: () => void }) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useState<Open>(null)
    const digits = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const money = (minor: number) => moneyText(minor, locale)
    const heading = `salary-advance-${a.id}`
    const items = [
        { label: t('salary_advance_approved_on'), value: dayLabel(a.approvedOn, locale) },
        {
            label: t('salary_advance_paid_back'),
            value: t('salary_advance_paid_back_value')
                .replace('{amount}', money(a.paidMinor))
                .replace('{n}', digits(a.taken))
                .replace('{count}', countOf(t, locale, a.months, 'installments')),
        },
        // What the final settlement took of it, at a contract's end (step 5b).
        ...(a.atEnd && a.atEnd.takenMinor > 0 ? [{
            label: t('salary_advance_taken_at_end'),
            value: t('salary_advance_taken_at_end_value').replace('{amount}', money(a.atEnd.takenMinor)).replace('{day}', dayLabel(a.atEnd.on, locale)),
        }] : []),
        // Settled early and repaid: what was left, and how.
        ...(a.settled && a.repaid ? [{
            label: t('salary_advance_settled'),
            value: t(`salary_advance_settled_${a.settled.by}`).replace('{amount}', money(a.settled.amountMinor)).replace('{day}', dayLabel(a.settled.on, locale)),
        }] : []),
        ...(!a.repaid ? [{ label: t('salary_advance_left'), value: `${money(a.leftMinor)} ${t('egp')}` }] : []),
        ...(a.next ? [{
            label: t('salary_advance_next'),
            value: t(a.next.to ? 'salary_advance_next_rest_value' : 'salary_advance_next_value')
                .replace('{amount}', money(a.next.amountMinor)).replace('{month}', payrollMonthName(locale, a.next)),
        }] : []),
        // Owed since their contract ended, in place of the next installment: no payroll takes it (step 5b).
        ...(a.owed && a.atEnd ? [{ label: t('salary_advance_owed'), value: t('salary_advance_owed_since').replace('{day}', dayLabel(a.atEnd.on, locale)) }] : []),
    ]
    const done = () => { setOpen(null); reload() }
    return (
        // A titled part of the card, as each access review is.
        <section className="ui-subsection" aria-labelledby={heading}>
            <h3 className="ui-subsection-title" id={heading}>
                {t('salary_advance_card_of').replace('{amount}', money(a.amountMinor))}{' '}
                {a.repaid
                    ? <StatusBadge tone="good">{t('salary_advance_repaid')}</StatusBadge>
                    : a.owed
                        ? <StatusBadge tone="waiting">{t('salary_advance_owed')}</StatusBadge>
                        : <StatusBadge tone="progress">{t('salary_advance_repaying')}</StatusBadge>}
            </h3>
            <Details items={items} />
            {manage && !a.repaid && (
                <div className="ui-card-actions">
                    {!a.settled && <Button size="sm" onClick={() => setOpen('settle')}>{t('salary_advance_settle_button')}</Button>}
                    {a.moveTo.length > 0 && <Button size="sm" onClick={() => setOpen('move')}>{t('salary_advance_move_button')}</Button>}
                </div>
            )}
            {/* Only while something's due: read again repaid, as it may be meanwhile, neither stays open (Codex review on PR 454).
                Owed since their contract ended, it's still settled, received (step 5b). */}
            {open === 'settle' && !a.repaid && <SettleDialog advance={a} onClose={() => setOpen(null)} onDone={done} />}
            {open === 'move' && a.next && <MoveDialog advance={a} onClose={() => setOpen(null)} onDone={done} />}
        </section>
    )
}

/**
 * Sends one of the two, and says what came of it: the code not entered is the
 * step-up dialog's to say; changed meanwhile, above the buttons, with the card
 * read again.
 */
function useManage(advance: AdvanceBalance, onDone: () => void, done: string) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const [changed, setChanged] = useState(false)
    const send = (what: 'settle' | 'move', body: Record<string, unknown>) => action.run(what, async () => {
        try {
            const res = await fetch(what === 'settle'
                ? `/api/salary-advances/${encodeURIComponent(advance.id)}/settle`
                : `/api/salary-advances/${encodeURIComponent(advance.id)}/move`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // What the dialog showed, which the server compares with it now.
                body: JSON.stringify({ ...body, taken: advance.taken, settled: advance.settled?.by ?? null, due: advance.next ? payrollMonthKey(advance.next) : '', left: advance.leftMinor }),
            })
            if (!res.ok) {
                const answer = await res.json().catch(() => ({}))
                if (answer.code === 'STEP_UP_REQUIRED' || answer.code === 'MFA_ENROL_REQUIRED') return
                if (answer.code === 'SALARY_ADVANCE_CHANGED' || answer.code === 'SALARY_ADVANCE_NOT_FOUND') {
                    setChanged(true)
                    return
                }
                showToast(answer.error || t('error_generic'), 'error')
                return
            }
            showToast(done, 'success')
            onDone()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    })
    return { action, changed, send }
}

function SettleDialog({ advance: a, onClose, onDone }: { advance: AdvanceBalance; onClose: () => void; onDone: () => void }) {
    const { t, locale } = useLanguage()
    const [by, setBy] = useState<SettleWay | ''>('')
    const [missing, setMissing] = useState(false)
    const { action, changed, send } = useManage(a, onDone, t('salary_advance_settled_ok'))
    // By the next payroll only while a payroll would take it: owed since their contract ended, it's received (step 5b).
    const next = a.owed ? null : a.next
    const ways = SETTLE_WAYS.filter(w => w !== 'PAYROLL' || next)
    const money = (minor: number) => moneyText(minor, locale)
    const digits = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const from = a.taken + 1
    // After a final settlement took part of it, what's left isn't whole installments any more (step 5b).
    const left = (a.atEnd && a.atEnd.takenMinor > 0 ? t('salary_advance_settle_left_after_end')
        : from < a.months ? t('salary_advance_settle_left').replace('{to}', digits(a.months)) : t('salary_advance_settle_left_one'))
        .replace('{amount}', money(a.leftMinor)).replace('{n}', digits(from)).replace('{m}', digits(a.months))
    const submit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = e.currentTarget
        if (settleCheck(by)) {
            setMissing(true)
            requestAnimationFrame(() => form.querySelector<HTMLElement>('input[name="settle-by"]')?.focus())
            return
        }
        void send('settle', { by })
    }
    return (
        <Dialog open onClose={onClose} title={t('salary_advance_settle_title')}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <p className="ui-prose">{left}</p>
                <Choice legend={t('salary_advance_settle_label')} name="settle-by" value={by}
                    onChange={v => { setBy(v as SettleWay); setMissing(false) }}
                    warning={missing ? t('salary_advance_settle_missing') : undefined}
                    hint={by === 'PAYROLL' && next ? t('salary_advance_settle_payroll_hint').replace('{month}', payrollMonthName(locale, next)) : undefined}
                    options={ways.map(w => ({ value: w, label: t(`salary_advance_settle_${w}`) }))} />
                {changed && <p className="ui-error" role="alert">{t('salary_advance_changed_meanwhile')}</p>}
                <DialogActions>
                    <Button onClick={changed ? onDone : onClose}>{changed ? t('close') : t('cancel')}</Button>
                    {!changed && <Button type="submit" variant="primary" disabled={action.running} busy={action.is('settle')}>{t('salary_advance_settle_button')}</Button>}
                </DialogActions>
            </form>
        </Dialog>
    )
}

/** Moving the next installment: opened here, and on Payroll from its warning of debts over the limit. */
export function MoveDialog({ advance: a, onClose, onDone }: { advance: AdvanceBalance; onClose: () => void; onDone: () => void }) {
    const { t, locale } = useLanguage()
    const options = a.moveTo.map(m => ({ value: payrollMonthKey(m), label: t('salary_advance_month_payroll').replace('{month}', payrollMonthName(locale, m)) }))
    const [to, setTo] = useState(options[0]?.value ?? '')
    const { action, changed, send } = useManage(a, onDone, t('salary_advance_moved_ok'))
    const next = a.next!
    const money = (minor: number) => moneyText(minor, locale)
    const digits = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const intro = (next.to ? t('salary_advance_move_intro_rest') : t('salary_advance_move_intro').replace('{n}', digits(next.number)).replace('{m}', digits(a.months)))
        .replace('{amount}', money(next.amountMinor)).replace('{month}', payrollMonthName(locale, next))
    const submit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void send('move', { to })
    }
    return (
        <Dialog open onClose={onClose} title={t('salary_advance_move_title')}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <p className="ui-prose">{intro}</p>
                <Field label={t('salary_advance_move_label')} hint={t('salary_advance_move_hint')}>{p => (
                    <Select {...p} name="move-to" value={to} onChange={e => setTo(e.target.value)} options={options} />
                )}</Field>
                {changed && <p className="ui-error" role="alert">{t('salary_advance_changed_meanwhile')}</p>}
                <DialogActions>
                    <Button onClick={changed ? onDone : onClose}>{changed ? t('close') : t('cancel')}</Button>
                    {!changed && <Button type="submit" variant="primary" disabled={action.running} busy={action.is('move')}>{t('salary_advance_move_submit')}</Button>}
                </DialogActions>
            </form>
        </Dialog>
    )
}
