'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import useSWR from 'swr'
import { MinusCircleIcon, PlusCircleIcon } from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import { Button, ButtonLink, Card, Choice, Field, Page, PageHeader, TextArea, TextInput } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { COPY, MAX_DAYS, MAX_EGP, daysError, fixedError, refusedDays, type AdjustmentKind, type AdjustmentUnit } from '@/lib/adjustment-form'
import { sentenceOf } from '@/lib/server-sentence'
import { apiErrorText } from '@/lib/api-error-text'
import { fetcher } from '@/lib/swr-fetcher'
import { useCan, useViewer } from '@/lib/useCan'
import { useModules } from '@/lib/useModules'
import { returnPlace } from '@/lib/return-place'
import { useReturnPlace } from '@/lib/useReturnPlace'

/** Add a bonus or deduction to this month’s pay, in days or fixed EGP. */
export default function AddAdjustment({ kind }: { kind: AdjustmentKind }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { can } = useCan()
    const modules = useModules()
    // The list as it was left, for Cancel.
    const listHref = useReturnPlace('/dashboard/employees')
    const router = useRouter()
    const { id } = useParams<{ id: string }>()
    // The layout's viewer while the session loads, as can() is: asked of
    // the session alone, their own pay showed the form until it came.
    const viewer = useViewer()
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const copy = COPY[kind]

    // Adjusting pay is theirs who may (the list offers it only to them), and
    // nobody's own (ROLES_PLAN.md §4.2, rule 5): said here, where the form
    // let them fill it in and the server refused it.
    const mayAdjust = can('salary_adjustments.add')
    const own = !!viewer?.id && viewer.id === id
    const person = useSWR<{ data: { firstName: string; lastName: string } }>(mayAdjust && id && !own ? `/api/users?id=${id}` : null, fetcher)
    const name = person.data?.data ? `${person.data.data.firstName} ${person.data.data.lastName}`.trim() : ''

    const [unit, setUnit] = useState<AdjustmentUnit>('DAYS')
    const [amount, setAmount] = useState('')
    const [reason, setReason] = useState('')
    const [amountWrong, setAmountWrong] = useState('')
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    // Refocus the amount after a failed submission once the input is enabled again.
    const [focusAmount, setFocusAmount] = useState<{ n: number } | null>(null)

    // Reloading or closing the tab with something typed asks first; not once it's being sent.
    const started = !!(amount || reason)
    useEffect(() => {
        if (!started || loading) return
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [started, loading])

    useEffect(() => {
        if (!focusAmount || loading) return
        document.querySelector<HTMLElement>('[name="amount"]')?.focus()
    }, [focusAmount, loading])

    if (!mayAdjust) return <AccessDenied />

    const fixed = unit === 'EGP'
    const limit = fixed ? MAX_EGP : MAX_DAYS
    const max = limit.toLocaleString(intl)
    const wrongAmount = (message: string) => {
        setAmountWrong(message)
        setFocusAmount(f => ({ n: (f?.n ?? 0) + 1 }))
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')
        setFocusAmount(null)
        const wrong = (fixed ? fixedError : daysError)(amount)
        if (wrong) return wrongAmount(t(wrong).replace('{max}', max))
        setAmountWrong('')
        setLoading(true)
        try {
            // The server asks for an authenticator code first, where it's due,
            // and sends this again once it's given (StepUpInterceptor).
            const res = await fetch(`/api/users/${id}/${copy.path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ amount: Number(amount.trim()), unit, reason: reason.trim() }),
            })
            if (!res.ok) {
                const text = await res.text()
                let answer: { error?: string; english?: string } | null = null
                try { answer = JSON.parse(text) } catch { /* not JSON: said as it came */ }
                if (fixed && sentenceOf(answer) === 'Invalid fixed EGP amount') {
                    wrongAmount(t('adj_new_egp_invalid'))
                } else if (!fixed && refusedDays(answer)) wrongAmount(t('adj_new_days_invalid'))
                else setError(apiErrorText(text, t('error_generic')))
                setLoading(false)
                return
            }
            showToast(t(COPY[kind].added), 'success')
            router.push(returnPlace('/dashboard/employees'))
            router.refresh()
        } catch {
            setError(t('error_generic'))
            setLoading(false)
        }
    }

    // Whose pay, once it's known; its line kept meanwhile, so the form doesn't move when it comes.
    const [before, after] = t('adj_new_for').split('{name}')
    const subtitle = name ? <>{before}<bdi>{name}</bdi>{after}</> : ' '

    return (
        <Page>
            <PageHeader title={t(copy.title)} subtitle={own ? undefined : subtitle} back={{ href: '/dashboard/employees', label: modules.label('employees') }} />
            <Card>
                {own ? <p className="ui-card-note">{t('adj_new_own_pay')}</p> : (
                    <form onSubmit={handleSubmit} noValidate className="ui-form">
                        {!fixed && <p className="ui-card-note">{t(copy.hint)}</p>}
                        {/* Two choices, so radios, not a dropdown (DESIGN.md §5.5, §7.47). */}
                        <Choice legend={t('adj_new_amount_type')} name="unit" value={unit} onChange={(next: AdjustmentUnit) => {
                            if (loading) return
                            setUnit(next)
                            setAmount('')
                            setAmountWrong('')
                            setError('')
                        }} options={[
                            { value: 'DAYS' as AdjustmentUnit, label: t('adj_new_days_label'), disabled: loading },
                            { value: 'EGP' as AdjustmentUnit, label: t('egp'), disabled: loading },
                        ]} />
                        <Field label={t(fixed ? 'adj_new_egp_label' : 'adj_new_days_label')}
                            hint={t(fixed ? 'adj_new_egp_hint' : 'adj_new_days_hint').replace('{max}', max)}
                            error={amountWrong || undefined}>{p => (
                            <TextInput {...p} name="amount" type="number" inputMode="decimal" min={0} max={limit} step="any" autoComplete="off"
                                value={amount} disabled={loading}
                                onChange={e => { setAmount(e.target.value); setAmountWrong('') }} />
                        )}</Field>
                        <Field label={t('adj_new_reason_label')}>{p => (
                            <TextArea {...p} name="reason" dir="auto" autoComplete="off" value={reason} disabled={loading} onChange={e => setReason(e.target.value)} />
                        )}</Field>
                        {error && <p className="ui-error" role="alert">{error}</p>}
                        <div className="ui-form-actions">
                            <Button type="submit" variant="primary" icon={kind === 'BONUS' ? PlusCircleIcon : MinusCircleIcon} busy={loading}>{t(copy.button)}</Button>
                            <ButtonLink href={listHref}>{t('cancel')}</ButtonLink>
                        </div>
                    </form>
                )}
            </Card>
        </Page>
    )
}
