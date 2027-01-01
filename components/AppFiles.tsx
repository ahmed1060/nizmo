'use client'

import { useEffect, useRef } from 'react'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { APP_FILE_EVENT, fileToShare, filesPlugin, handOver, homeShareSheet, pressedFile, shareFile, type AppFile, type FilesPlugin, type ShareSheet } from '@/lib/mobile/files'

/** Said only when a file takes longer than this to come: most don't. */
const SLOW_MS = 600

/** How long a file that came too late for its press waits for the next one. */
const READY_MS = 60_000

/**
 * Where the phone has to open a file itself (LATER_CHANGES_PLAN.md §7.77): a
 * link to one, anywhere in Nizmo and the client's area, is handed to the
 * Nizmo app, whose web view can't open or save it, or on an iPhone's home
 * screen to the share sheet, as iOS would open it there with no way back.
 * One file at a time: another press while one is on its way does nothing.
 * Renders nothing, and does nothing in a browser's tab.
 */
export default function AppFiles() {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const busy = useRef(false)
    // Came after its press had run out: the next press on the same link opens it at once.
    const ready = useRef<{ from: string; file: File; until: number } | null>(null)

    useEffect(() => {
        const plugin = filesPlugin()
        const sheet = plugin ? null : homeShareSheet()
        if (!plugin && !sheet) return

        const toApp = async (phone: FilesPlugin, file: AppFile, quiet: () => void) => {
            // Once the phone has it, its own screen says the rest.
            const end = await handOver({
                open: o => { quiet(); return phone.open(o) },
                save: o => { quiet(); return phone.save(o) },
            }, file)
            if (end === 'saved') showToast(t('app_file_saved'), 'success')
            else if (end === 'no-viewer') showToast(t('app_file_no_viewer'), 'error')
        }
        const toSheet = async (phone: ShareSheet, file: AppFile, quiet: () => void) => {
            const kept = ready.current
            ready.current = null
            const here = kept && kept.from === file.from && Date.now() < kept.until ? kept.file : null
            const shared = here ?? await fileToShare(file)
            quiet()
            // The sheet covers the page, and some iPhones never say that it closed: the next press mustn't wait for that.
            busy.current = false
            if (await shareFile(phone, shared) !== 'press-again') return
            // Refused straight from a press too: another one wouldn't help.
            if (here) throw new Error('The share sheet was refused.')
            if (typeof file.from === 'string') ready.current = { from: file.from, file: shared, until: Date.now() + READY_MS }
            showToast(t('app_file_ready'), 'info')
        }

        const give = async (file: AppFile) => {
            if (busy.current) return
            busy.current = true
            const slow = setTimeout(() => showToast(t('app_file_coming'), 'info'), SLOW_MS)
            const quiet = () => clearTimeout(slow)
            try {
                if (plugin) await toApp(plugin, file, quiet)
                else if (sheet) await toSheet(sheet, file, quiet)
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
