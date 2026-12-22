'use client'

import { useState } from 'react'
import { EyeIcon } from '@phosphor-icons/react/ssr'
import { Button } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { postSessionUpdate } from '@/lib/session-update'
import { announcePreview } from '@/lib/client-portal-preview'

export function OpenClientPortalPreview({ clientId }: { clientId: string }) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const [opening, setOpening] = useState(false)

    const open = async () => {
        const tab = window.open('about:blank', '_blank')
        if (!tab) {
            showToast(t('portal_preview_blocked'), 'error')
            return
        }
        tab.opener = null
        setOpening(true)
        const session = await postSessionUpdate({ previewClientId: clientId })
        const started = session?.user?.clientPortalPreview
        if (started?.clientId === clientId) {
            announcePreview(started.auditId)
            tab.location.replace('/portal')
        } else {
            tab.close()
            showToast(t('portal_preview_failed'), 'error')
        }
        setOpening(false)
    }

    return <Button icon={EyeIcon} onClick={open} busy={opening}>{t('portal_preview_action')}</Button>
}
