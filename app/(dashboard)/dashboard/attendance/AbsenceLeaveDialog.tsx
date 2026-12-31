'use client'

import { useState } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { countOf } from '@/lib/plural'
import { workDays } from '@/lib/day-off-range'
import { MAX_DAYS } from '@/lib/adjustment-form'
import { ASKED_DAY_OFF_TYPES, DAY_OFF_TYPE_LABEL, type AskedDayOffType } from '@/lib/day-off-types'
import { Button, Choice, Details, Dialog, DialogActions, Field, Select, TextArea, TextInput } from '@/components/ui'
import { useFigures } from './period'

/**
 * An absent day turned into leave from Exceptions (ATTENDANCE_PLAN.md §13.1,
 * mark-leave): its type, the days it takes, from the balance or the salary as
 * approving leave asks (DayOffDialogs.tsx), and why. Where they asked for
 * leave themselves that still waits, it's that request that's approved, with
 * its own type and reason.
 */

/** What an absent day can become: their balance, and the leave they asked for that covers it, where there's some. */
export type LeaveOffer = { credit: number; asked: { id: string; type: string; from: string; to: string; reason: string | null } | null }
export type LeaveChoice = { type: AskedDayOffType; days: number; from: 'CREDIT' | 'SALARY'; reason: string }

/** The server's own limit on a reason (lib/validations/attendance-request.schema.ts). */
const REASON_MAX = 500

type Props = {
    /** Whose day, in the page's language. */
    name: string
    /** The absent day, "2026-10-15". */
    day: string
    offer: LeaveOffer
    busy: boolean
    onClose: () => void
    onSave: (choice: LeaveChoice) => void
}

export default function AbsenceLeaveDialog(props: Props) {
    const { t } = useLanguage()
    return (
        <Dialog open onClose={props.onClose} title={t(props.offer.asked ? 'exc_leave_approve' : 'exc_leave')}>
            <AbsenceLeaveForm {...props} />
        </Dialog>
    )
}

export function AbsenceLeaveForm({ name, day, offer, busy, onClose, onSave }: Props) {
    const { t, locale } = useLanguage()
    const { date } = useFigures()
    const { asked, credit } = offer
    const [type, setType] = useState<AskedDayOffType>('REGULAR')
    const [days, setDays] = useState(String(asked ? workDays(asked.from, asked.to) : 1))
    const [chosen, setChosen] = useState<'CREDIT' | 'SALARY'>('CREDIT')
    const [reason, setReason] = useState('')
    const [errors, setErrors] = useState<{ days?: string; reason?: string }>({})
    const typed = days.trim() ? Number(days) : NaN
    // As approving leave does: a balance that can't cover the days takes them out of the salary, whatever was picked.
    const short = (Number.isFinite(typed) ? typed : 0) > credit
    const from = short ? 'SALARY' : chosen

    const save = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = e.currentTarget
        const found = {
            days: Number.isFinite(typed) && typed >= 0 && typed <= MAX_DAYS ? undefined : t('requests_day_off_days_invalid'),
            reason: asked || reason.trim().length >= 3 ? undefined : t('punch_reason_required'),
        }
        setErrors(found)
        if (found.days || found.reason) {
            requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
            return
        }
        onSave({ type, days: typed, from, reason: reason.trim() })
    }

    const facts = [{ label: t('punch_person'), value: name }, { label: t('punch_date'), value: date(day) }]
    return (
        <form className="ui-form" noValidate onSubmit={save}>
            <Details items={asked ? [
                ...facts,
                { label: t('exc_leave_type'), value: t(DAY_OFF_TYPE_LABEL[asked.type] ?? 'regular_day_off') },
                // Leave of several days is approved whole, so which they are is said.
                ...(asked.from !== asked.to ? [{ label: t('dates_label'), value: `${date(asked.from)} – ${date(asked.to)}` }] : []),
                ...(asked.reason ? [{ label: t('exc_leave_asked_reason'), value: asked.reason }] : []),
            ] : [...facts, { label: t('exc_what'), value: t('audit_value_ABSENCE') }]} />
            <p>{t(asked ? 'exc_leave_approve_hint' : 'exc_leave_hint')}</p>
            {!asked && (
                <Field label={t('exc_leave_type')}>{f => (
                    <Select {...f} value={type} disabled={busy} onChange={e => setType(e.target.value as AskedDayOffType)}
                        options={ASKED_DAY_OFF_TYPES.map(v => ({ value: v, label: t(DAY_OFF_TYPE_LABEL[v]) }))} />
                )}</Field>
            )}
            <p>{t('approve_dayoff_balance').replace('{name}', name).replace('{days}', countOf(t, locale, credit, 'days'))}</p>
            <Field label={t('days_to_deduct_label')} error={errors.days}>{f => (
                <TextInput {...f} type="number" autoComplete="off" inputMode="decimal" min="0" step="0.5" value={days} disabled={busy}
                    onChange={e => { setDays(e.target.value); setErrors(x => ({ ...x, days: undefined })) }} />
            )}</Field>
            <Choice
                legend={t('deduct_from_label')}
                name="leave-from"
                value={from}
                onChange={setChosen}
                options={[
                    { value: 'CREDIT', label: t('deduct_from_credit'), disabled: busy || short },
                    { value: 'SALARY', label: t('deduct_from_salary'), disabled: busy },
                ]}
                warning={short ? t('insufficient_credit') : undefined}
            />
            {!asked && (
                <Field label={t('punch_reason')} error={errors.reason}>{f => (
                    <TextArea {...f} name="reason" value={reason} maxLength={REASON_MAX} disabled={busy}
                        onChange={e => { setReason(e.target.value); setErrors(x => ({ ...x, reason: undefined })) }} />
                )}</Field>
            )}
            <DialogActions>
                <Button onClick={onClose} disabled={busy}>{t('cancel')}</Button>
                <Button variant="primary" type="submit" disabled={busy} busy={busy}>{t(asked ? 'approve_button' : 'exc_leave')}</Button>
            </DialogActions>
        </form>
    )
}
