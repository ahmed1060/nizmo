'use client'

import { useLanguage } from '@/context/LanguageContext'
import { renewalDayText } from '@/lib/renewals'
import { useHydrated } from '@/lib/useHydrated'

/**
 * A day on the renewals register, such as «٢٠ فبراير», with its year once it's
 * another than this one's, kept on one line. Said once in the browser, as
 * SafeDate's dates are: the server's Intl can write it otherwise.
 */
export function RenewalDay({ day, today }: { day: string; today: string }) {
    const { locale } = useLanguage()
    const hydrated = useHydrated()
    return <span className="ui-nowrap">{hydrated ? renewalDayText(day, today, locale) : null}</span>
}
