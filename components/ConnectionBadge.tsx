'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { WifiHighIcon, WifiSlashIcon } from '@phosphor-icons/react/ssr'
import { Icon } from '@/components/ui/Icon'
import { useLanguage } from '@/context/LanguageContext'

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

/** Whether the browser says it has a connection; true on the server. */
export function useOnline() {
    return useSyncExternalStore(subscribe, isOnline, serverOnline)
}

/**
 * The connection badge as the approved mockup draws it (canvas
 * N9tvb9q6XEB2LELjQ19Cuc, "No connection badge (PR 545)"): in the top bar, at
 * its end side, so it never covers a page's own buttons. Offline it's light
 * red with a crossed-out Wi-Fi icon and stays; when the connection returns
 * it turns green with a Wi-Fi icon for 3 seconds, then goes. The icon says
 * the state without the colour. On a phone the top bar has no room for
 * the words, so the badge is its icon alone and the words are for screen
 * readers (Codex review on PR 545).
 *
 * `corner`: the copy for a page with no top bar (sign-in and the like),
 * fixed at the top end corner; hidden by CSS wherever a top bar is shown.
 */
export default function ConnectionBadge({ corner = false }: { corner?: boolean }) {
    const { t } = useLanguage()
    const online = useOnline()
    const [restored, setRestored] = useState(false)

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

    return (
        <span role="status" className={corner ? 'ui-connection-slot ui-connection-corner' : 'ui-connection-slot'}>
            {!online && (
                <span className="ui-connection-badge" data-tone="problem">
                    <Icon icon={WifiSlashIcon} size={18} />
                    <span className="ui-connection-words">{t('connection_offline')}</span>
                </span>
            )}
            {online && restored && (
                <span className="ui-connection-badge" data-tone="good">
                    <Icon icon={WifiHighIcon} size={18} />
                    <span className="ui-connection-words">{t('connection_restored')}</span>
                </span>
            )}
        </span>
    )
}
