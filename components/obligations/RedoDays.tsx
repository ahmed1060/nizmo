'use client'
import { useLanguage } from '@/context/LanguageContext'
import SafeDate from '@/components/SafeDate'
import { Field, TextInput } from '@/components/ui'
import { EXTEND_DAYS_MAX, extendedDeadline, redoDaysOf } from '@/lib/deadline-extension'
import { useNow } from '@/lib/useNow'

/**
 * Days to redo an obligation rejected past its deadline
 * (LATER_CHANGES_PLAN.md §7.34, 34a-3; DESIGN.md, Days to redo a rejected
 * obligation): in the reject dialog, under the reason. With days, it says it
 * goes back to In progress and by when, counted as Extend deadline counts:
 * today on the company's clock, at the deadline's own time of day, plus the
 * days. With none, it says it stays rejected; with days out of range, neither,
 * and Reject waits.
 */
export default function RedoDays({ item, timeZone, now, value, onChange }: {
    item: { deadline: string | Date; extendedTo?: string | Date | null }
    timeZone: string
    now: number
    value: string
    onChange: (value: string) => void
}) {
    const { t, locale } = useLanguage()
    // Today as it is while the dialog's open, not when the page was drawn (as the extend dialog's, PR 477).
    const today = Math.max(now, useNow())
    const redo = redoDaysOf(value)
    const to = redo?.days ? extendedDeadline(item, redo.days, timeZone, new Date(today)) : null
    const [before, after] = t('obligation_reject_back_by').split('{date}')
    return (
        <>
            <Field label={t('obligation_reject_days')} hint={t('obligation_reject_days_hint')}>{p => (
                <TextInput {...p} name="redoDays" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
                    value={value} onChange={e => onChange(e.target.value)} />
            )}</Field>
            <p className="ui-hint" aria-live="polite">
                {to ? <>{before}<SafeDate date={to} locale={locale} />{after}</> : redo ? t('obligation_reject_stays') : null}
            </p>
        </>
    )
}
