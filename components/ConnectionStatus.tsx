'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { WifiHighIcon, WifiSlashIcon } from '@phosphor-icons/react/ssr'
import { Icon } from '@/components/ui/Icon'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { OFFLINE_WRITE_EVENT, type OfflineWrite } from '@/lib/offline-request'

const isOnline = () => navigator.onLine !== false
const serverOnline = () => true

function subscribe(hear: () => void) {
    window.addEventListener('online', hear)
    window.addEventListener('offline', hear)
    return () => {
        window.removeEventListener('online', hear)
        window.removeEventListener('offline', hear)
    }
}

export default function ConnectionStatus() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const online = useSyncExternalStore(subscribe, isOnline, serverOnline)
    const [restored, setRestored] = useState(false)
    const banner = useRef<HTMLDivElement>(null)

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const cancel = () => {
            clearTimeout(timer)
            setRestored(false)
        }
        const back = () => {
            clearTimeout(timer)
            setRestored(true)
            timer = setTimeout(() => setRestored(false), 3000)
        }
        window.addEventListener('online', back)
        window.addEventListener('offline', cancel)
        return () => {
            clearTimeout(timer)
            window.removeEventListener('online', back)
            window.removeEventListener('offline', cancel)
        }
    }, [])

    useEffect(() => {
        const warn = (event: Event) => {
            const failure = (event as CustomEvent<OfflineWrite>).detail
            showToast(t(failure === 'not-sent' ? 'connection_save_offline' : 'connection_save_unconfirmed'), 'error', { connection: true })
        }
        window.addEventListener(OFFLINE_WRITE_EVENT, warn)
        return () => window.removeEventListener(OFFLINE_WRITE_EVENT, warn)
    }, [showToast, t])

    useEffect(() => {
        const region = banner.current
        if (!region) return
        const style = document.documentElement.style
        const measure = () => style.setProperty('--connection-banner-height', `${region.getBoundingClientRect().height}px`)
        const observer = new ResizeObserver(measure)
        measure()
        observer.observe(region)
        return () => {
            observer.disconnect()
            style.removeProperty('--connection-banner-height')
        }
    }, [])

    return (
        <div ref={banner} role="status" className="ui-connection-region">
            {/* The approved mockup (canvas KwRyaaZ6ZfZ7yeWRRX5TAf): an icon beside the words, over a hairline. */}
            {!online && <p className="ui-connection-banner" data-tone="waiting"><Icon icon={WifiSlashIcon} size={16} />{t('connection_offline')}</p>}
            {online && restored && <p className="ui-connection-banner" data-tone="good"><Icon icon={WifiHighIcon} size={16} />{t('connection_restored')}</p>}
        </div>
    )
}
