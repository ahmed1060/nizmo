'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Dialog } from '@/components/ui'
import { useBusyAction } from '@/lib/useBusyAction'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'

/**
 * An older balance on a reviewed task, with no cost lines of its own to pay one
 * by one, recorded as paid in cash for one person, or for the task when it names
 * no one. Costs are paid from the Costs page only now, so this is where such a
 * balance is settled. The server decides it again (TaskService.updatePayment):
 * who may pay whom, a company that doesn't pay in cash, a part not approved yet.
 * The task's own balance, no one's share, is paid by paying the whole task, so
 * its words say that everything still owed on the task goes with it.
 */
export default function LegacyBalancePayDialog({ taskId, title, userId, name, amount, onRecording, onRecorded, onClose }: {
    taskId: string
    title: string
    userId: string | null
    name: string
    amount: string
    onRecording: () => () => void
    onRecorded: () => void
    onClose: () => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const busy = useBusyAction()
    const [note, setNote] = useState('')

    const record = async () => {
        setNote('')
        const answered = onRecording()
        try {
            const response = await fetch(`/api/tasks/${taskId}/payment`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ paymentStatus: 'PAID', ...(userId ? { targetUserId: userId } : {}) }),
            }).catch(() => null)
            if (response?.status === 401) {
                showToast(SESSION_EXPIRED_MESSAGE, 'error')
                redirectAfterSessionExpiry(router)
                return
            }
            if (!response?.ok) {
                const data = await response?.json().catch(() => null)
                setNote(typeof data?.error === 'string' ? data.error : t('failed_update_payment_status'))
                return
            }
            showToast(t('costs_pay_legacy_done'), 'success')
            onRecorded()
            onClose()
        } finally {
            answered()
        }
    }

    const close = () => { if (!busy.running) onClose() }
    return (
        <Dialog open onClose={close} title={t('costs_pay_legacy_title')} actions={<>
            <Button onClick={close} disabled={busy.running}>{t('cancel')}</Button>
            <Button variant="primary" busy={busy.running} onClick={() => { void busy.run('record', record) }}>
                {t('costs_pay_legacy_confirm')}
            </Button>
        </>}>
            {note && <p className="ui-dialog-note" role="alert">{note}</p>}
            <p>{userId
                ? t('costs_pay_legacy_body').replace('{amount}', amount).replace('{name}', name)
                : t('costs_pay_legacy_task_body').replace('{title}', title)}</p>
        </Dialog>
    )
}
