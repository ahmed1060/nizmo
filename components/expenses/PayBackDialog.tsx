'use client'

import { useEffect, useReducer, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Choice, Dialog, Field, TextInput } from '@/components/ui'
import { PAY_BACK_CLOSED, payBackPart, payBackReady, payBackStep, payBackWayOffered, payOfferOf, type ExpenseRow, type PayBackWay } from '@/lib/expenses'
import { dayLabel } from '@/lib/cash-advances'
import { useBusyAction } from '@/lib/useBusyAction'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { REFUSAL_KEYS, moneyIn, refusalWords } from './shared'
import { payslipMonthName } from '@/lib/expense-payslip'

type Way = PayBackWay

/**
 * Pay back (LATER_CHANGES_PLAN.md §7.25, 25b-1; DESIGN.md §5.5, Expenses):
 * "Pay back 6,000.00 EGP to Karim Saeed", with what it was for and the date,
 * and how it's paid back. From their custody, where the company uses cash
 * advances and they hold some: part or all of it, up to what they hold and
 * the amount, the rest in cash, worked out. Or in cash. Paid, whose it is is
 * told. Paid, changed or gone meanwhile, it says so above the buttons, and the
 * list is drawn again.
 */
export default function PayBackDialog({ expense, viewerId, onClose, onPaid }: {
    expense: ExpenseRow | null
    viewerId: string
    onClose: () => void
    onPaid: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const money = moneyIn(locale, t('egp'))
    const action = useBusyAction()
    const busy = action.running
    // Each opening starts afresh and closing forgets it all, as the dialog stays on the page (Codex on PR 462).
    const [state, dispatch] = useReducer(payBackStep, PAY_BACK_CLOSED)
    const { offer, way, typed, failed: loadFailed, tries } = state
    const [note, setNote] = useState<string | null>(null)
    if (expense && state.shown !== expense.id) {
        dispatch({ type: 'open', id: expense.id })
        setNote(null)
    } else if (!expense && state.shown !== null) {
        dispatch({ type: 'close' })
        setNote(null)
    }

    // What they hold, asked each time it's opened: custody first where there's some, all of it up to the amount.
    // A failed load says so, with Try again, never taken as none.
    const openId = state.shown
    const expenseAmount = Number(expense?.amount ?? 0)
    useEffect(() => {
        if (!openId) return
        let live = true
        fetchRetrying(`/api/expenses/${encodeURIComponent(openId)}/pay`)
            .then(res => (res.ok ? res.json() : null))
            .catch(() => null)
            .then((body: unknown) => {
                if (!live) return
                const found = payOfferOf(body)
                dispatch(found ? { type: 'loaded', id: openId, offer: found, amount: expenseAmount } : { type: 'failed', id: openId })
            })
        return () => { live = false }
    }, [openId, expenseAmount, tries])

    const close = () => { if (!busy) onClose() }
    const amount = Number(expense?.amount ?? 0)
    const part = payBackPart(state, amount)
    const ready = payBackReady(state, amount)
    const cash = !!offer && payBackWayOffered(offer, 'CASH')
    const rest = part === null ? null : Math.round((amount - part) * 100) / 100
    const first = (name: string) => name.split(' ')[0] || name
    const month = offer?.payslip ? payslipMonthName(offer.payslip, locale) : null

    const pay = async () => {
        if (!expense || !ready) return
        setNote(null)
        const res = await fetch(`/api/expenses/${encodeURIComponent(expense.id)}/pay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ way, ...(way === 'CUSTODY' && { fromCustody: part, seenRunning: offer?.held }), seenAt: expense.updatedAt }),
        }).catch(() => null)
        if (!res) { showToast(t('error_generic'), 'error'); return }
        if (!res.ok) {
            const { code, text } = await refusalWords(res, t)
            if (code === 'CUSTODY_BALANCE_CHANGED') {
                setNote(text)
                dispatch({ type: 'retry' })
                return
            }
            if (code && REFUSAL_KEYS[code]) { setNote(text); onPaid(); return }
            showToast(text, 'error')
            return
        }
        showToast(way === 'PAYSLIP' && month
            ? t('expenses_payslip_toast').replace('{month}', month)
            : expense.userId === viewerId ? t('expenses_paid_own_toast') : t('expenses_paid_toast').replace('{name}', first(expense.personName)), 'success')
        onPaid()
        onClose()
    }

    return (
        <Dialog
            open={!!expense}
            onClose={close}
            title={t('expenses_pay_title').replace('{amount}', money(amount)).replace('{name}', expense?.personName ?? '')}
            actions={<>
                {note && <p className="ui-dialog-note" role="alert">{note}</p>}
                <Button onClick={close} disabled={busy}>{t('cancel')}</Button>
                <Button variant="primary" busy={busy} aria-disabled={!ready || undefined}
                    onClick={() => { if (ready) void action.run('pay', pay) }}>
                    {way === 'PAYSLIP' ? t('expenses_pay_confirm_payslip') : t('expenses_pay_confirm')}
                </Button>
            </>}
        >
            {expense && (
                <div className="ui-dialog-body">
                    <p className="ui-hint"><bdi>{expense.purpose}</bdi>{' '}<span className="ui-nowrap">{dayLabel(expense.spentOn, locale)}</span></p>
                    {loadFailed
                        ? <div className="ui-field" role="alert">
                            <p className="ui-error">{t('expenses_pay_load_failed')}</p>
                            <div><Button size="sm" onClick={() => dispatch({ type: 'retry' })}>{t('try_again')}</Button></div>
                        </div>
                        : !offer
                        ? <p className="ui-hint" role="status">{t('expenses_pay_loading')}</p>
                        : offer.methods?.length === 0
                        ? <p className="ui-hint" role="alert">{t('costs_pay_method_unavailable')}</p>
                        : <>
                            <Choice<Way>
                                legend={t('expenses_pay_how')}
                                name="pay-way"
                                value={way}
                                onChange={w => dispatch({ type: 'way', way: w })}
                                options={[
                                    ...(offer.custody ? [{ value: 'CUSTODY' as const, label: t('expenses_pay_way_CUSTODY') }] : []),
                                    ...(cash ? [{ value: 'CASH' as const, label: t('expenses_pay_way_CASH') }] : []),
                                    ...(offer.payslip ? [{ value: 'PAYSLIP' as const, label: t('expenses_pay_way_PAYSLIP') }] : []),
                                ]}
                                hint={way === 'CUSTODY'
                                    ? t('expenses_pay_holds').replace('{name}', first(expense.personName)).replace('{amount}', money(offer.held))
                                    : way === 'PAYSLIP' && month
                                    ? t('expenses_pay_payslip_hint').replaceAll('{month}', month)
                                    : t('expenses_pay_cash_hint')}
                            />
                            {way === 'CUSTODY' && (
                                <div className="ui-field-row ui-field-row-top">
                                    {cash && <Field label={t('expenses_pay_from_custody')} hint={t('expenses_pay_custody_hint')}
                                        error={typed && part === null ? t('expenses_err_custody_invalid') : undefined}>{p => (
                                        <TextInput {...p} name="fromCustody" autoComplete="off" inputMode="decimal" value={typed} onChange={e => dispatch({ type: 'typed', typed: e.target.value })} />
                                    )}</Field>}
                                    {cash && <div className="ui-field">
                                        <span className="ui-label">{t('expenses_pay_rest_cash')}</span>
                                        <strong className="ui-num" aria-live="polite">{rest === null ? '—' : money(rest)}</strong>
                                    </div>}
                                    {part !== null && <div className="ui-field">
                                        <span className="ui-label">{t('advances_balance_after')}</span>
                                        <strong className="ui-num" aria-live="polite">{money(offer.held - part)}</strong>
                                        {offer.held - part < 0 && <p className="ui-hint">{t('expenses_pay_custody_negative').replace('{amount}', money(part - offer.held))}</p>}
                                    </div>}
                                </div>
                            )}
                        </>}
                </div>
            )}
        </Dialog>
    )
}
