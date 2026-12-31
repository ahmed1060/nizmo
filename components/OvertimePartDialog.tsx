'use client'

import { useState } from 'react'
import { Button, Details, Dialog, DialogActions, Field, TextArea, TextInput } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import type { TranslationKey } from '@/lib/translations'
import { countOf } from '@/lib/plural'

type T = (key: TranslationKey) => string

/** The minutes typed, or null while they aren't a whole number from 1 up. */
const typedMinutes = (typed: string) => {
    const n = Number(typed)
    return typed.trim() !== '' && Number.isInteger(n) && n > 0 ? n : null
}

/** What the minutes typed leave unpaid, under their field, as they're typed. */
export function overtimePartHint(typed: string, worked: number, t: T, locale: string): string {
    const n = typedMinutes(typed)
    if (n === worked) return t('overtime_part_all')
    const of = (key: TranslationKey) => t(key).replace('{n}', countOf(t, locale, worked, 'minutes'))
    return n === null || n > worked ? of('overtime_part_of') : of('overtime_part_rest').replace('{rest}', countOf(t, locale, worked - n, 'minutes'))
}

/** What's wrong with the minutes typed, under their field: none, or more than the day's overtime. */
export function overtimePartError(typed: string, worked: number, t: T, locale: string): string | undefined {
    const n = typedMinutes(typed)
    if (n === null) return t('requests_overtime_minutes_required')
    return n > worked ? t('overtime_part_over').replace('{n}', countOf(t, locale, worked, 'minutes')) : undefined
}

/**
 * Approving part of a day's overtime (ATTENDANCE_PLAN.md §13.1), from
 * Attendance's Exceptions and from Requests: how many of its minutes, with
 * what's left unpaid said under them, and why, if there's something to say,
 * which whoever worked it is told. The page sends it, and closes this once
 * it's saved; refused, it stays open with what's typed.
 */
export default function OvertimePartDialog({ title, confirm, person, date, minutes, running, onClose, onApprove }: {
    title: string
    confirm: string
    /** Whose, and which day, as the page writes them. */
    person: string
    date: string
    /** The day's overtime. */
    minutes: number
    running: boolean
    onClose: () => void
    onApprove: (minutes: number, reason: string) => void
}) {
    const { t, locale } = useLanguage()
    const [typed, setTyped] = useState('')
    const [reason, setReason] = useState('')
    const [error, setError] = useState<string | undefined>()
    // Not while it works: closing then would hide the answer.
    const close = () => { if (!running) onClose() }

    const submit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (running) return
        const form = e.currentTarget
        const wrong = overtimePartError(typed, minutes, t, locale)
        setError(wrong)
        if (wrong) {
            requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
            return
        }
        onApprove(Number(typed), reason.trim())
    }

    return (
        <Dialog open onClose={close} title={title}>
            <form className="ui-form" noValidate onSubmit={submit}>
                <Details items={[
                    { label: t('punch_person'), value: <bdi>{person}</bdi> },
                    { label: t('punch_date'), value: date },
                    { label: t('day_overtime'), value: countOf(t, locale, minutes, 'minutes') },
                ]} />
                <Field label={t('overtime_part_minutes')} hint={overtimePartHint(typed, minutes, t, locale)} error={error}>{f => (
                    <TextInput {...f} name="minutes" type="number" inputMode="numeric" min="1" max={minutes} step="1" autoComplete="off" value={typed} disabled={running}
                        onChange={e => { setTyped(e.target.value); setError(undefined) }} />
                )}</Field>
                <Field label={t('punch_reason')} hint={t('overtime_part_reason_hint')}>{f => (
                    <TextArea {...f} name="reason" dir="auto" maxLength={500} value={reason} disabled={running} onChange={e => setReason(e.target.value)} />
                )}</Field>
                <DialogActions>
                    <Button onClick={close} disabled={running}>{t('cancel')}</Button>
                    <Button variant="primary" type="submit" disabled={running} busy={running}>{confirm}</Button>
                </DialogActions>
            </form>
        </Dialog>
    )
}
