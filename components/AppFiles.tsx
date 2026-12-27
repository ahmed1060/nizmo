'use client'

import { useEffect, useRef } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { APP_FILE_EVENT, filesPlugin, handOver, pressedFile, type AppFile } from '@/lib/mobile/files'

/** Said only when a file takes longer than this to come: most don't. */
const SLOW_MS = 600

/**
 * Inside the Nizmo app only (LATER_CHANGES_PLAN.md §7.77): a link to a file,
 * anywhere in Nizmo and the client's area, is opened or saved by the phone,
 * which the app's web view can't do itself. One file at a time: another press
 * while one is on its way does nothing. Renders nothing.
 */
export default function AppFiles() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const busy = useRef(false)

    useEffect(() => {
        const plugin = filesPlugin()
        if (!plugin) return
        const give = async (file: AppFile) => {
            if (busy.current) return
            busy.current = true
            const slow = setTimeout(() => showToast(t('app_file_coming'), 'info'), SLOW_MS)
            // Once the phone has it, its own screen says the rest.
            const quiet = () => clearTimeout(slow)
            const phone = {
                open: (o: Parameters<typeof plugin.open>[0]) => { quiet(); return plugin.open(o) },
                save: (o: Parameters<typeof plugin.save>[0]) => { quiet(); return plugin.save(o) },
            }
            try {
                const end = await handOver(phone, file)
                if (end === 'saved') showToast(t('app_file_saved'), 'success')
                else if (end === 'no-viewer') showToast(t('app_file_no_viewer'), 'error')
            } catch {
                showToast(t('app_file_failed'), 'error')
            } finally {
                quiet()
                busy.current = false
            }
        }
        // Before the page's own handlers: inside a dialog or a row that opens, they stop the press there.
        const onClick = (e: MouseEvent) => {
            const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
            const file = link && pressedFile(link, window.location.href)
            if (!file) return
            e.preventDefault()
            void give(file)
        }
        const onGiven = (e: Event) => { void give((e as CustomEvent<AppFile>).detail) }
        window.addEventListener('click', onClick, true)
        window.addEventListener(APP_FILE_EVENT, onGiven)
        return () => {
            window.removeEventListener('click', onClick, true)
            window.removeEventListener(APP_FILE_EVENT, onGiven)
        }
    }, [t, showToast])
    return null
}
