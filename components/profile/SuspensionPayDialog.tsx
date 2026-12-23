'use client'
import { useRef, useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { Button, Choice, Dialog, DialogActions } from '@/components/ui'
import { countOf } from '@/lib/plural'
import type { SuspensionAnswer, SuspensionQuestion } from '@/lib/suspension-pay'

/**
 * "Lift the suspension", asked wherever a suspended account is made active
 * again: whether the days it was suspended come out of their pay
 * (LATER_CHANGES_PLAN.md §7.69). The profile's form and the Employees list
 * send the change, and the server says when there's something to ask.
 *
 * Neither answer is picked for them. Answered, it stays open until the change
 * is sent, as a confirmation does (DESIGN.md §5.5, Dialog). onConfirm hands
 * back what's wrong, said under the choice, or null once it's sent, when
 * whoever opened it closes it.
 */
export function SuspensionPayDialog({ name, asked, onCancel, onConfirm }: {
    name: string
    asked: SuspensionQuestion
    onCancel: () => void
    onConfirm: (answer: SuspensionAnswer) => Promise<string | null>
}) {
    const { t, locale } = useLanguage()
    const form = useRef<HTMLFormElement>(null)
    const [pay, setPay] = useState<'' | 'DEDUCT' | 'PAY'>('')
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const days = (n: number) => countOf(t, locale, n, 'days')
    const from = new Date(`${asked.from}T00:00:00.000Z`).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    const [before, after] = t('suspension_pay_body').split('{name}')
    const filled = (text: string | undefined) => (text ?? '').replace('{date}', from).replace('{days}', days(asked.days + asked.paidDays + asked.decidedDays))

    const cancel = () => { if (!busy) onCancel() }
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (busy) return
        if (!pay) {
            setError(t('suspension_pay_required'))
            form.current?.querySelector<HTMLInputElement>('input[name="suspensionPay"]')?.focus()
            return
        }
        setError(null)
        setBusy(true)
        try {
            setError(await onConfirm({ deduct: pay === 'DEDUCT', days: asked.days }))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Dialog open onClose={cancel} title={t('suspension_pay_title')}>
            <form ref={form} className="ui-form" noValidate onSubmit={submit}>
                <p>{filled(before)}<bdi>{name}</bdi>{filled(after)}</p>
                {asked.decidedDays > 0 && <p>{t('suspension_pay_decided').replace('{days}', days(asked.decidedDays))}</p>}
                {asked.paidDays > 0 && <p>{t('suspension_pay_approved').replace('{days}', days(asked.paidDays))}</p>}
                <Choice legend={t('suspension_pay_label').replace('{days}', days(asked.days))} name="suspensionPay" value={pay} onChange={v => { setPay(v); setError(null) }}
                    options={[
                        { value: 'DEDUCT', label: t('suspension_pay_deduct'), disabled: busy },
                        { value: 'PAY', label: t('suspension_pay_keep'), disabled: busy },
                    ]}
                    hint={t('suspension_pay_hint')}
                    warning={error ?? undefined} />
                <DialogActions>
                    <Button onClick={cancel} disabled={busy}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={busy}>{t('suspension_pay_confirm')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}
