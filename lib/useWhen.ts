import { useLanguage } from '@/context/LanguageContext'
import { useNow } from '@/lib/useNow'

/** Midnight of the day a moment falls on, here, as a count of days. */
export const localDay = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000 }

/** A moment inside a sentence, in the page's language: today or yesterday with its time, or its date before that. */
export function useWhen(): (iso: string) => string {
    const { t, locale } = useLanguage()
    const now = useNow()
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    return iso => {
        const at = new Date(iso)
        const days = localDay(now) - localDay(at.getTime())
        if (days > 1) return t('tax_when_on').replace('{date}', at.toLocaleDateString(intl, { day: 'numeric', month: 'long', year: 'numeric' }))
        return t(days === 1 ? 'tax_when_yesterday' : 'tax_when_today').replace('{time}', at.toLocaleTimeString(intl, { hour: 'numeric', minute: '2-digit', hour12: true }))
    }
}
