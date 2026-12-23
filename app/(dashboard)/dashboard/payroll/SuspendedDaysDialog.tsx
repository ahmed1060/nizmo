'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Choice, Dialog, DialogActions } from '@/components/ui'
import { countOf } from '@/lib/plural'

/** Whose suspended days are decided, how many the decision covers, and what it was, to change it. */
export type SuspendedDays = { userId: string; name: string; days: number; was: 'DEDUCT' | 'PAY' | null }

/**
 * Whether someone's suspended days in the month on screen come out of the
 * salary (LATER_CHANGES_PLAN.md §7.71), for that month only: whether they're
 * suspended doesn't change. Neither answer is picked for them; one being
 * changed shows what it was.
 */
export function SuspendedDaysDialog({ person, year, month, companyId, onClose, onDone }: {
    person: SuspendedDays
    year: number
    month: number
    companyId: string | null
    onClose: () => void
    /** Decided, or found changed: the register is read again. */
    onDone: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const form = useRef<HTMLFormElement>(null)
    const [pay, setPay] = useState<'' | 'DEDUCT' | 'PAY'>(person.was ?? '')
    const [days, setDays] = useState(person.days)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    const [before, after] = t('suspended_days_body').replace('{month}', monthName).split('{name}')

    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (busy) return
        if (!pay) {
            setError(t('suspension_pay_required'))
            form.current?.querySelector<HTMLInputElement>('input[name="suspendedDays"]')?.focus()
            return
        }
        setError(null)
        setBusy(true)
        try {
            const res = await fetch(`/api/payroll/${year}/${month}/suspended-days`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId: companyId || undefined, userId: person.userId, deduct: pay === 'DEDUCT', days }),
            })
            const body = await res.json().catch(() => null)
            // Another number of days than was shown, as where it was lifted meanwhile: shown, and asked again.
            const now = body?.code === 'SUSPENDED_DAYS_CHANGED' ? body.details?.days : null
            if (typeof now === 'number' && now > 0) {
                setDays(now)
                setError(t('suspension_pay_changed'))
                return
            }
            // The code it asked for wasn't given, and the prompt said so: nothing is saved, and it's still here.
            if (body?.code === 'STEP_UP_REQUIRED' || body?.code === 'MFA_ENROL_REQUIRED') return
            showToast(res.ok ? t('suspended_days_saved') : (body?.error || t('error_generic')), res.ok ? 'success' : 'error')
            onDone()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setBusy(false)
        }
    }

    return (
        <Dialog open onClose={() => { if (!busy) onClose() }} title={t('suspended_days_title')}>
            <form ref={form} className="ui-form" noValidate onSubmit={submit}>
                <p>{before}<bdi>{person.name}</bdi>{after}</p>
                <Choice legend={t('suspension_pay_label').replace('{days}', countOf(t, locale, days, 'days'))} name="suspendedDays" value={pay} onChange={v => { setPay(v); setError(null) }}
                    options={[
                        { value: 'DEDUCT', label: t('suspension_pay_deduct'), disabled: busy },
                        { value: 'PAY', label: t('suspension_pay_keep'), disabled: busy },
                    ]}
                    hint={t('suspended_days_hint')}
                    warning={error ?? undefined} />
                <DialogActions>
                    <Button onClick={onClose} disabled={busy}>{t('cancel')}</Button>
                    <Button type="submit" variant="primary" busy={busy}>{t('save')}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}
