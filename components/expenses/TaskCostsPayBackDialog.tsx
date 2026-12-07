'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Choice, Dialog, Field, TextInput } from '@/components/ui'
import { useBusyAction } from '@/lib/useBusyAction'
import { custodyPartOf, type PayBackWay } from '@/lib/expenses'
import { payslipMonthName } from '@/lib/expense-payslip'
import type { CostFilters, TaskCostPaymentPreview as Preview, TaskCostPaymentScope } from '@/lib/task-cost-payment'
import { moneyIn, refusalWords } from './shared'

async function send(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    return fetch('/api/tasks/payment/pay-back', {
        method: 'POST', credentials: 'same-origin', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
}

export default function TaskCostsPayBackDialog({ filters, scope, onClose, onRecording, onRecorded }: {
    filters: CostFilters
    scope: TaskCostPaymentScope
    onClose: () => void
    onRecording: () => () => void
    onRecorded: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const busy = useBusyAction()
    const [preview, setPreview] = useState<Preview | null>(null)
    const [failed, setFailed] = useState(false)
    const [attempt, retry] = useState(0)
    const [way, setWay] = useState<PayBackWay | null>(null)
    const [input, setInput] = useState('')
    const [note, setNote] = useState('')
    const money = moneyIn(locale, t('egp'))

    const request = useMemo(() => ({ filters, scope }), [filters, scope])
    useEffect(() => {
        const controller = new AbortController()
        send({ ...request, action: 'preview' }, controller.signal)
            .then(async response => {
                if (!response.ok) throw new Error('Preview unavailable')
                const { data } = await response.json() as { data: Preview }
                if (!controller.signal.aborted) {
                    setPreview(data)
                    setFailed(false)
                }
            })
            .catch(() => { if (!controller.signal.aborted) setFailed(true) })
        return () => controller.abort()
    }, [request, attempt])

    const groups = new Map<string, { rows: Preview['rows']; amount: number; recipient: string }>()
    for (const row of preview?.rows ?? []) {
        const group = groups.get(row.userId) ?? { rows: [], amount: 0, recipient: row.recipient }
        group.rows.push(row)
        group.amount += row.amount
        groups.set(row.userId, group)
    }
    const first = preview?.rows.length === 1 ? preview.rows[0] : null
    const total = preview?.total ?? 0
    const canUse = (way: PayBackWay) => preview?.offers.length === groups.size && groups.size > 0 && preview.offers.every(offer => offer.methods.includes(way))
    const cash = canUse('CASH')
    const part = first ? custodyPartOf(!cash || input === '' ? first.amount : input, first.amount) : null
    const options = [
        ...(cash ? [{ value: 'CASH' as const, label: t('expenses_pay_way_CASH') }] : []),
        ...(canUse('CUSTODY') ? [{ value: 'CUSTODY' as const, label: t('expenses_pay_way_CUSTODY') }] : []),
        ...(canUse('PAYSLIP') ? [{ value: 'PAYSLIP' as const, label: t('expenses_pay_way_PAYSLIP') }] : []),
    ]
    const selected = way ?? options[0]?.value ?? 'CASH'
    const offered = options.some(option => option.value === selected)
    const ready = !failed && offered && !!preview?.digest && (selected !== 'CUSTODY' || !first || part !== null)
    const reload = () => { setPreview(null); setFailed(false); retry(value => value + 1) }

    const record = async () => {
        if (!ready || !preview?.digest) return
        setNote('')
        const method = selected === 'CUSTODY'
            ? { way: selected, ...(first && { fromCustody: part }), seenByRecipient: Object.fromEntries(preview.offers.map(offer => [offer.userId, offer.running])) }
            : selected === 'PAYSLIP'
            ? { way: selected, seenByRecipient: Object.fromEntries(preview.offers.map(offer => [offer.userId, offer.payslip])) }
            : { way: selected }
        const answered = onRecording()
        try {
            await save(method, preview.digest)
        } finally {
            answered()
        }
    }

    const save = async (method: object, digest: string) => {
        const response = await send({ ...request, action: 'record', digest, method }).catch(() => null)
        if (!response) { setNote(t('error_generic')); return }
        if (!response.ok) {
            const refusal = await refusalWords(response, t)
            setNote(refusal.text)
            if (response.status === 409) reload()
            return
        }
        showToast(t(selected === 'PAYSLIP' ? 'costs_pay_queued' : 'costs_pay_recorded'), 'success')
        onRecorded()
        onClose()
    }

    const close = () => { if (!busy.running) onClose() }
    return (
        <Dialog open onClose={close} title={t('expenses_pay_back')} actions={<>
            <Button onClick={close} disabled={busy.running}>{t('cancel')}</Button>
            <Button variant="primary" busy={busy.running} disabled={!ready} onClick={() => { void busy.run('record', record) }}>
                {t(selected === 'PAYSLIP' ? 'expenses_pay_confirm_payslip' : 'expenses_pay_confirm')}
            </Button>
        </>}>
            {note && <p className="ui-dialog-note" role="alert">{note}</p>}
            {failed && <div className="ui-field" role="alert">
                <p className="ui-error">{t('expenses_pay_load_failed')}</p>
                <Button size="sm" onClick={reload}>{t('try_again')}</Button>
            </div>}
            {!failed && !preview && <p className="ui-hint" role="status">{t('expenses_pay_loading')}</p>}
            {preview && <div className="ui-dialog-body">
                {preview.unresolvedCount > 0 && <p className="ui-hint">{t('costs_pay_legacy_review')}</p>}
                {groups.size === 0 ? <p>{t('costs_pay_no_items')}</p> : <>
                    <div className="ui-field">
                        <span className="ui-label">{t('costs_total_due')}</span>
                        <strong className="ui-num">{money(total)}</strong>
                    </div>
                    {[...groups.entries()].map(([id, group]) => {
                        const offer = preview.offers.find(found => found.userId === id)
                        const deduction = first ? part ?? 0 : group.amount
                        return <div className="ui-field" key={id}>
                            <strong><bdi>{group.recipient}</bdi> · {money(group.amount)}</strong>
                            <ul>
                                {group.rows.map(row => <li key={row.costId}>
                                    <bdi>{row.description ? `${row.title} · ${row.description}` : row.title}</bdi> · {money(row.amount)}
                                </li>)}
                            </ul>
                            {selected === 'CUSTODY' && offer?.running != null && <span className="ui-hint">
                                {t('advances_balance_after')} <strong>{money(offer.running - deduction)}</strong>
                            </span>}
                            {selected === 'PAYSLIP' && offer?.payslip && <span className="ui-hint">
                                {payslipMonthName(offer.payslip, locale)}
                            </span>}
                        </div>
                    })}
                    {options.length === 0 ? <p className="ui-hint" role="alert">{t('costs_pay_method_unavailable')}</p>
                    : <Choice<PayBackWay> name="task-cost-pay-way" legend={t('expenses_pay_how')}
                        value={selected} onChange={setWay} options={options}
                        hint={selected === 'CASH' ? t('costs_pay_cash_handed_over') : undefined}
                    />}
                    {selected === 'CUSTODY' && cash && first && <Field label={t('expenses_pay_from_custody')}
                        hint={t('expenses_pay_custody_hint')}
                        error={part === null ? t('expenses_err_custody_invalid') : undefined}>
                        {props => <TextInput {...props} inputMode="decimal" value={input}
                            placeholder={first.amount.toFixed(2)} onChange={event => setInput(event.target.value)} />}
                    </Field>}
                    {selected === 'CUSTODY' && cash && first && part !== null && <p className="ui-hint">
                        {t('expenses_pay_rest_cash')} <strong>{money(total - part)}</strong>
                    </p>}
                </>}
            </div>}
        </Dialog>
    )
}
