'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { TrashIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import SafeDate from '@/components/SafeDate'
import { Button, Card, Dialog, Field, TextArea } from '@/components/ui'
import { nameIn } from '@/lib/names'
import { useBusyAction } from '@/lib/useBusyAction'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import { OBLIGATION_COMMENT_MAX, commentTextOf } from '@/lib/obligation-comment'

/** A comment as the page reads it (lib/services/obligation-comment.service.ts). */
export type ObligationCommentView = {
    id: string
    authorId: string | null
    authorSuperAdminId?: string | null
    authorName: string
    authorNameAr: string | null
    text: string
    createdAt: string | Date
}

/**
 * An obligation's comments (LATER_CHANGES_PLAN.md §7.33, 33d-1; DESIGN.md, An
 * obligation's comments and history): one card at the end of its page, for
 * whoever may open it. Newest first; a comment's writer may delete it.
 */
export default function ObligationComments({ obligationId, comments, userId }: {
    obligationId: string
    comments: ObligationCommentView[]
    userId: string
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    const action = useBusyAction()
    const [text, setText] = useState('')
    const [deleting, setDeleting] = useState<ObligationCommentView | null>(null)
    const ready = commentTextOf(text) !== null

    const fail = async (res: Response) => {
        if (res.status === 401) {
            showToast(SESSION_EXPIRED_MESSAGE, 'error')
            redirectAfterSessionExpiry(router)
            return
        }
        const data = await res.json().catch(() => ({}))
        showToast(data.error || t('failed_save_generic'), 'error')
    }

    const post = async () => {
        const sent = text
        const res = await fetch(`/api/obligations/${obligationId}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: sent }),
        })
        if (!res.ok) return fail(res)
        // Only what was sent: words typed while it was on its way stay (review on PR 474).
        setText(current => current === sent ? '' : current)
        showToast(t('obligation_comment_posted'), 'success')
        router.refresh()
    }

    const remove = async (comment: ObligationCommentView) => {
        const res = await fetch(`/api/obligations/${obligationId}/comments/${comment.id}`, { method: 'DELETE' })
        if (!res.ok) return fail(res)
        setDeleting(null)
        router.refresh()
    }

    const newestFirst = [...comments].reverse()

    return (
        <Card title={t('obligation_comments_title')}>
            <Field label={t('obligation_comment_add')}>{p => (
                <TextArea {...p} name="comment" autoComplete="off" rows={3} maxLength={OBLIGATION_COMMENT_MAX}
                    value={text} onChange={e => setText(e.target.value)} />
            )}</Field>
            <div className="ui-form-actions">
                <Button variant="primary" busy={action.is('post')} aria-disabled={!ready || undefined}
                    onClick={() => { if (ready) void action.run('post', post) }}>
                    {t('obligation_comment_post')}
                </Button>
            </div>
            {newestFirst.length === 0
                ? <p className="ui-hint">{t('obligation_comments_none')}</p>
                : (
                    <ol className="ui-notes">
                        {newestFirst.map(comment => (
                            <li key={comment.id}>
                                <div className="ui-note-head">
                                    <strong><bdi>{nameIn(locale, { en: comment.authorName, ar: comment.authorNameAr })}</bdi></strong>
                                    <span className="ui-hint"><SafeDate date={comment.createdAt} locale={locale} /></span>
                                    {(comment.authorId === userId || comment.authorSuperAdminId === userId) && (
                                        <Button size="sm" variant="quiet" icon={TrashIcon} onClick={() => setDeleting(comment)}>{t('delete')}</Button>
                                    )}
                                </div>
                                <p className="ui-note-text" dir="auto">{comment.text}</p>
                            </li>
                        ))}
                    </ol>
                )}
            <Dialog
                open={deleting !== null}
                onClose={() => { if (!action.running) setDeleting(null) }}
                title={t('obligation_comment_delete_title')}
                actions={<>
                    <Button onClick={() => setDeleting(null)} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="danger" busy={action.is('delete')} disabled={action.running}
                        onClick={() => { if (deleting) void action.run('delete', () => remove(deleting)) }}>
                        {t('delete')}
                    </Button>
                </>}
            >
                <p className="ui-note-text" dir="auto">{deleting?.text}</p>
            </Dialog>
        </Card>
    )
}
