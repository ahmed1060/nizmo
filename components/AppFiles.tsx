'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { FileComing } from '@/components/ui/FileComing'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { APP_FILE_EVENT, filesPlugin, handOver, homeShareSheet, pressedFile, type AppFile } from '@/lib/mobile/files'
import { homeFiles, type HomeFile } from '@/lib/mobile/home-files'

/** Said only when a file takes longer than this to come: most don't. */
const SLOW_MS = 600

/** Gives each file that's pressed, or that a page makes, to what hands it to the phone. Returns what stops that. */
function onFiles(give: (file: AppFile) => void): () => void {
    // Before the page's own handlers: inside a dialog or a row that opens, they stop the press there.
    const onClick = (e: MouseEvent) => {
        const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
        const file = link && pressedFile(link, window.location.href)
        if (!file) return
        e.preventDefault()
        give(file)
    }
    const onGiven = (e: Event) => give((e as CustomEvent<AppFile>).detail)
    window.addEventListener('click', onClick, true)
    window.addEventListener(APP_FILE_EVENT, onGiven)
    return () => {
        window.removeEventListener('click', onClick, true)
        window.removeEventListener(APP_FILE_EVENT, onGiven)
    }
}

/**
 * Where the phone has to open a file itself (LATER_CHANGES_PLAN.md §7.77): a
 * link to one, anywhere in Nizmo and the client's area, is handed to the
 * Nizmo app, whose web view can't open or save it, or on an iPhone's home
 * screen to the share sheet, as iOS would open it there with no way back.
 * One file at a time: another press while one is on its way does nothing.
 * Draws only the home screen's window for a file that takes a while, and
 * does nothing in a browser's tab.
 */
export default function AppFiles() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const pathname = usePathname()
    const busy = useRef(false)
    const home = useRef<ReturnType<typeof homeFiles> | null>(null)
    const [shown, setShown] = useState<HomeFile | null>(null)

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
        return onFiles(file => { void give(file) })
    }, [t, showToast])

    // Once, whatever the language does meanwhile: a file may be on its way.
    useEffect(() => {
        const sheet = homeShareSheet()
        if (!sheet) return
        const files = home.current = homeFiles(sheet, setShown)
        const stop = onFiles(files.give)
        return () => { stop(); files.dismiss(); home.current = null }
    }, [])

    // A file goes with the page it was pressed on: on another, as by going back or being signed out, it's let go.
    useEffect(() => { home.current?.dismiss() }, [pathname])

    return <FileComing now={shown} onOpen={() => home.current?.open()} onAgain={() => home.current?.again()} onClose={() => home.current?.dismiss()} />
}
