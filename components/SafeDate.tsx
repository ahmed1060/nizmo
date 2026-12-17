'use client'

import { useHydrated } from '@/lib/useHydrated'

interface SafeDateProps {
    date: string | Date | null | undefined
    showTime?: boolean
    hour12?: boolean
    format?: 'short' | 'long' | 'dateOnly' | 'timeOnly'
    className?: string
    locale?: string
    /** With the day of the week, as the Requests page shows its days (LATER_CHANGES_PLAN.md §7.55). */
    weekday?: boolean
}

export default function SafeDate({
    date,
    showTime = true,
    hour12 = true,
    format = 'long',
    className = '',
    locale = 'en-US',
    weekday = false,
}: SafeDateProps) {
    // Dates are formatted in the viewer's locale, which the server cannot know,
    // so nothing renders until hydration.
    const hydrated = useHydrated()

    if (!hydrated || !date) return null

    const d = new Date(date)
    if (isNaN(d.getTime())) return null

    const l = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const named = weekday ? { weekday: locale === 'ar' ? 'long' as const : 'short' as const } : {}

    if (format === 'dateOnly') {
        return (
            <span className={className}>
                {d.toLocaleDateString(l, { ...named, day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
        )
    }

    if (format === 'timeOnly') {
        return (
            <span className={className}>
                {d.toLocaleTimeString(l, { hour: 'numeric', minute: '2-digit', hour12 })}
            </span>
        )
    }

    if (format === 'short') {
        return (
            <span className={className}>
                {d.toLocaleDateString(l, { ...named, day: 'numeric', month: 'short' })}
                {showTime && `, ${d.toLocaleTimeString(l, { hour: 'numeric', minute: '2-digit', hour12 })}`}
            </span>
        )
    }

    // Default 'long'
    return (
        <span className={className}>
            {d.toLocaleDateString(l, { ...named, day: 'numeric', month: 'short', year: 'numeric' })}
            {showTime && ', '}
            {showTime && d.toLocaleTimeString(l, { hour: 'numeric', minute: '2-digit', hour12 })}
        </span>
    )
}
