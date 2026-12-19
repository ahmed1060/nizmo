'use client'

import { useEffect, useState } from 'react'
import { EyeIcon } from '@phosphor-icons/react/ssr'
import { Button, PageNote } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { postSessionUpdate } from '@/lib/session-update'
import { replacePage } from '@/lib/replace-page'

export function OpenClientPortalPreview({ clientId }: { clientId: string }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [opening, setOpening] = useState(false)

    const open = async () => {
        const tab = window.open('about:blank', '_blank')
        if (!tab) {
            showToast(t('portal_preview_failed'), 'error')
            return
        }
        tab.opener = null
        setOpening(true)
        const session = await postSessionUpdate({ previewClientId: clientId })
        if (session?.user?.clientPortalPreview?.clientId === clientId) tab.location.replace('/portal')
        else {
            tab.close()
            showToast(t('portal_preview_failed'), 'error')
        }
        setOpening(false)
    }

    return <Button icon={EyeIcon} onClick={open} busy={opening}>{t('portal_preview_action')}</Button>
}

export function ClientPortalPreviewNote({ clientId, clientName, until }: { clientId: string; clientName: string; until: number }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [leaving, setLeaving] = useState(false)
    const destination = `/dashboard/clients/${encodeURIComponent(clientId)}`

    useEffect(() => {
        const timer = window.setTimeout(() => replacePage(destination), Math.max(0, until - Date.now()))
        return () => window.clearTimeout(timer)
    }, [destination, until])

    const exit = async () => {
        setLeaving(true)
        const session = await postSessionUpdate({ previewClientId: null })
        if (session && !session.user?.clientPortalPreview) {
            replacePage(destination)
            return
        }
        setLeaving(false)
        showToast(t('preview_exit_failed'), 'error')
    }

    return (
        <div className="ui-doc-screen-only">
            <PageNote tone="waiting" action={<Button busy={leaving} onClick={exit}>{t('preview_exit')}</Button>}>
                {t('portal_preview_note').replace('{client}', () => clientName)}
            </PageNote>
        </div>
    )
}
