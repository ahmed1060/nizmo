'use client'

import { useId, useRef, useState } from 'react'
import { CalendarBlankIcon, CaretDownIcon, CheckIcon } from '@phosphor-icons/react/ssr'
import { Button, CalendarMonth, CalendarPopup, Icon, MenuPopup } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { APPRAISAL_PERIODS, customDays, customPeriod, type NamedPeriod } from '@/lib/appraisal-period'
import { isoOf } from '@/lib/calendar-keys'
import { periodText } from '@/lib/calendar-text'
import type { TranslationKey } from '@/lib/translations'
import { useNow } from '@/lib/useNow'
import { startDay, usePickerKeyboard } from '@/lib/usePickerKeyboard'

const NAMES: Record<NamedPeriod, TranslationKey> = {
    last_month: 'appraisal_last_month', month: 'appraisal_month', last_year: 'appraisal_last_year', year: 'appraisal_year', all: 'appraisal_all',
}

/** One of the choices, ticked where it's the one picked. */
function PeriodChoice({ label, picked, onPick }: { label: string; picked: boolean; onPick: () => void }) {
    return (
        <button type="button" role="menuitemradio" aria-checked={picked} tabIndex={-1} className="ui-menu-item ui-period-choice" onClick={onPick}>
            {label}
            {picked && <Icon icon={CheckIcon} size={16} />}
        </button>
    )
}

/**
 * Which period performance is over (LATER_CHANGES_PLAN.md §7.72; DESIGN.md
 * §5.5, Employee appraisal): a field whose button says the one picked and
 * opens the choices. A custom one opens the calendar from the same button,
 * and is picked by its first day and then its last; until both are, nothing
 * changes. Done after one day picks that day.
 *
 * A menu, not a select: a select can't open the calendar again for someone
 * whose custom period is the one picked already.
 */
export default function PeriodPicker({ value, onChange, custom = true, named = false }: {
    /** A period, as lib/appraisal-period.ts writes one. */
    value: string
    onChange: (period: string) => void
    /** Whether two days of one's own can be picked. */
    custom?: boolean
    /** Says what it's the period of, where no title beside it does, as in a filter bar. */
    named?: boolean
}) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useState<'choices' | 'calendar' | null>(null)
    const [month, setMonth] = useState(() => new Date())
    // The first day of a custom one, while its last is being picked.
    const [first, setFirst] = useState<string | null>(null)
    const button = useRef<HTMLButtonElement>(null)
    const popup = useRef<HTMLDivElement>(null)
    const id = useId()
    const today = isoOf(new Date(useNow()))
    const days = customDays(value)
    const keys = usePickerKeyboard({
        isOpen: open === 'calendar', close: () => setOpen(null), currentMonth: month, setCurrentMonth: setMonth,
        isDisabled: iso => iso > today, rtl: locale === 'ar', maxDate: today, popupRef: popup,
    })

    const closeChoices = (refocus: boolean) => {
        setOpen(null)
        if (refocus) button.current?.focus()
    }
    const pick = (period: NamedPeriod) => {
        closeChoices(true)
        onChange(period)
    }
    const openCalendar = () => {
        // The focus first, so it comes back to the button from the calendar too.
        closeChoices(true)
        setFirst(null)
        keys.opened(startDay(days?.to ?? null, null, today))
        setOpen('calendar')
    }
    const pickDay = (iso: string) => {
        if (iso > today) return
        if (first === null) return setFirst(iso)
        onChange(customPeriod(first, iso))
        setOpen(null)
    }
    const done = () => {
        if (first !== null) onChange(customPeriod(first, first))
        setOpen(null)
    }

    const [start, end] = first !== null ? [first, first] : [days?.from, days?.to]

    return (
        <span className="ui-control has-start-icon ui-period-picker" data-custom={days ? true : undefined}>
            <Icon icon={CalendarBlankIcon} size={16} />
            <button ref={button} type="button" className="ui-input ui-period-button" aria-haspopup="menu" aria-expanded={open !== null}
                aria-controls={open === 'choices' ? id : undefined}
                onClick={() => open === null ? setOpen('choices') : open === 'choices' ? closeChoices(true) : setOpen(null)}>
                <span className={named ? 'ui-period-name' : 'ui-visually-hidden'}>{t(named ? 'appraisal_performance' : 'appraisal_period')}:</span>{' '}
                <span className="ui-period-value">{days ? periodText(days.from, days.to, locale, today) : t(NAMES[value as NamedPeriod] ?? NAMES.month)}</span>
            </button>
            <Icon icon={CaretDownIcon} size={16} className="ui-icon-end" />
            {open === 'choices' && (
                <MenuPopup id={id} label={t('appraisal_period')} button={button} onClose={closeChoices} wide>
                    {custom && <PeriodChoice label={t('appraisal_custom')} picked={days !== null} onPick={openCalendar} />}
                    {custom && <div role="separator" className="ui-menu-rule" />}
                    {APPRAISAL_PERIODS.map(period => <PeriodChoice key={period} label={t(NAMES[period])} picked={period === value} onPick={() => pick(period)} />)}
                </MenuPopup>
            )}
            <CalendarPopup open={open === 'calendar'} onClose={() => setOpen(null)} opener={button} keys={keys} label={t('appraisal_custom')}>
                <CalendarMonth month={month} onMonth={setMonth} maxDate={today} today={today} keys={keys} onPick={pickDay}
                    look={iso => ({ picked: iso === start || iso === end, inRange: !!start && !!end && iso > start && iso < end })} />
                <div className="ui-calendar-foot">
                    <span className="ui-calendar-next" aria-live="polite">{first === null ? t('select_start_date') : t('select_end_date')}</span>
                    <Button size="sm" className="ui-calendar-done" onClick={done}>{t('done')}</Button>
                </div>
            </CalendarPopup>
        </span>
    )
}
