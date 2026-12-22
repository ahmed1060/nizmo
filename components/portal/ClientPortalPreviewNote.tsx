'use client'

import { useEffect, useState } from 'react'
import { Button, PageNote } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { postSessionUpdate } from '@/lib/session-update'
import { replacePage } from '@/lib/replace-page'
import { nameIn } from '@/lib/names'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { announcePreview, watchPreview } from '@/lib/client-portal-preview'

export function ClientPortalPreviewNote({ previewId, clientId, clientName, clientNameAr, until }: { previewId: string; clientId: string; clientName: string; clientNameAr?: string | null; until: number }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const [leaving, setLeaving] = useState(false)
    const destination = `/dashboard/clients/${encodeURIComponent(clientId)}`

    useEffect(() => {
        const timer = window.setTimeout(() => replacePage(destination), Math.max(0, until - Date.now()))
        return () => window.clearTimeout(timer)
    }, [destination, until])

    // Another preview started, or this one ended, in another tab. Heard at once, and asked again
    // on coming back to a tab the browser had put to sleep; a failed answer changes nothing.
    useEffect(() => {
        const leave = () => replacePage(destination)
        const check = async () => {
            if (document.visibilityState !== 'visible') return
            const session = await fetchRetrying('/api/auth/session').then(r => r.ok ? r.json() : null, () => null)
            if (session?.user && session.user.clientPortalPreview?.auditId !== previewId) leave()
        }
        const stop = watchPreview(previewId, leave)
        document.addEventListener('visibilitychange', check)
        window.addEventListener('pageshow', check)
        return () => {
            stop()
            document.removeEventListener('visibilitychange', check)
            window.removeEventListener('pageshow', check)
        }
    }, [destination, previewId])

    const exit = async () => {
        setLeaving(true)
        const session = await postSessionUpdate({ previewClientId: null, previewId })
        const left = session?.user?.clientPortalPreview
        if (session && left?.auditId !== previewId) {
            if (!left) announcePreview(null)
            replacePage(destination)
            return
        }
        setLeaving(false)
        showToast(t('preview_exit_failed'), 'error')
    }

    return (
        <div className="ui-doc-screen-only">
            <PageNote tone="waiting" action={<Button busy={leaving} onClick={exit}>{t('preview_exit')}</Button>}>
                {t('portal_preview_note').replace('{client}', () => nameIn(locale, { en: clientName, ar: clientNameAr }))}
            </PageNote>
        </div>
    )
}
