'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { forgetOrigins, pageShown } from '@/lib/return-place'

const addressOf = (pathname: string, search: string) => {
    const query = new URLSearchParams(search).toString()
    return query ? `${pathname}?${query}` : pathname
}

/**
 * Notes which address each page of the dashboard was opened from, so its back
 * link returns to the list as it was left (lib/return-place.ts). The
 * browser's own Back and Forward open nothing: the page they go to keeps the
 * way back it had.
 */
export default function ReturnPlaces() {
    const address = addressOf(usePathname(), useSearchParams().toString())
    const shown = useRef<string | null>(null)
    const stepped = useRef<string | null>(null)

    useEffect(() => {
        const onStep = () => { stepped.current = addressOf(window.location.pathname, window.location.search) }
        window.addEventListener('popstate', onStep)
        return () => window.removeEventListener('popstate', onStep)
    }, [])

    useEffect(() => {
        const from = shown.current
        const byHistory = stepped.current === address
        shown.current = address
        stepped.current = null
        if (from === address) return
        if (from !== null) return pageShown(address, byHistory ? null : from)
        const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
        if (!load || load.type === 'navigate') forgetOrigins()
    }, [address])

    return null
}
