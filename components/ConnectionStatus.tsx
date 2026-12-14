'use client'

import { useEffect } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { OFFLINE_WRITE_EVENT, type OfflineWrite } from '@/lib/offline-request'
import ConnectionBadge, { useOnline } from '@/components/ConnectionBadge'

/**
 * For every screen at once: while offline, the page is marked
 * (html[data-offline]) so buttons that need the internet are greyed out and
 * say why (ui.css), a save stopped offline gets its toast, and a page with no
 * top bar gets the connection badge in its corner. The badge itself is in the
 * top bar (components/ConnectionBadge.tsx).
 */
export default function ConnectionStatus() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const online = useOnline()

    useEffect(() => {
        const root = document.documentElement
        if (online) {
            delete root.dataset.offline
            root.style.removeProperty('--needs-online')
            return
        }
        root.dataset.offline = 'true'
        root.style.setProperty('--needs-online', JSON.stringify(t('connection_needs_online')))
        return () => {
            delete root.dataset.offline
            root.style.removeProperty('--needs-online')
        }
    }, [online, t])

    useEffect(() => {
        const warn = (event: Event) => {
            const failure = (event as CustomEvent<OfflineWrite>).detail
            showToast(t(failure === 'not-sent' ? 'connection_save_offline' : 'connection_save_unconfirmed'), 'error', { connection: true })
        }
        window.addEventListener(OFFLINE_WRITE_EVENT, warn)
        return () => window.removeEventListener(OFFLINE_WRITE_EVENT, warn)
    }, [showToast, t])

    return <ConnectionBadge corner />
}
