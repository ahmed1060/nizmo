'use client'

import { CalendarCheckIcon } from '@phosphor-icons/react/ssr'
import { Field, Select } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { customDays, isFilterPeriod, type NamedPeriod } from '@/lib/appraisal-period'
import { periodText } from '@/lib/calendar-text'
import { isoOf } from '@/lib/calendar-keys'
import type { TranslationKey } from '@/lib/translations'
import { useNow } from '@/lib/useNow'

const NAMES: [NamedPeriod, TranslationKey][] = [['month', 'appraisal_month'], ['last_month', 'appraisal_last_month'], ['year', 'appraisal_year'], ['last_year', 'appraisal_last_year']]

/**
 * When something happened, as a list's filter (LATER_CHANGES_PLAN.md §7.73,
 * PR 5): completed on Tasks and Obligations, approved on Costs' lists. Each
 * choice says what it's about, "Completed: Last month". Two days a company
 * report's link asks for are a choice of their own while they're the ones
 * picked. The value is a period as lib/appraisal-period.ts writes one, or ''.
 */
export function PeriodSelect({ about, value, onChange }: {
    /** What happened: "Completed", "Approved". */
    about: string
    value: string
    onChange: (period: string) => void
}) {
    const { t, locale } = useLanguage()
    const today = isoOf(new Date(useNow()))
    const days = customDays(value)
    const said = (when: string) => `${about}: ${when}`
    return (
        <Field label={about} hideLabel>{p => (
            <Select {...p} icon={CalendarCheckIcon} value={isFilterPeriod(value) ? value : ''} onChange={e => onChange(e.target.value)} options={[
                { value: '', label: said(t('period_any')) },
                ...(days ? [{ value, label: said(periodText(days.from, days.to, locale, today)) }] : []),
                ...NAMES.map(([period, name]) => ({ value: period, label: said(t(name)) })),
            ]} />
        )}</Field>
    )
}
