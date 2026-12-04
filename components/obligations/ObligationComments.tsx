'use client'
import { Fragment, useState } from 'react'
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
import { sayHistory, type HistorySentence, type TwoNames } from '@/lib/obligation-history'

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

/** Its history as the page reads it (33d-2): lines oldest first, and the people they name. */
export type ObligationHistoryView = {
    entries: { id: string; at: string | Date; who: TwoNames | null; sentences: HistorySentence[] }[]
    people: Record<string, TwoNames>
}

type Item =
    | { kind: 'comment'; at: number; comment: ObligationCommentView }
    | { kind: 'history'; at: number; entry: ObligationHistoryView['entries'][number] }

/**
 * An obligation's comments (LATER_CHANGES_PLAN.md §7.33, 33d-1; DESIGN.md, An
 * obligation's comments and history): one card at the end of its page, for
 * whoever may open it. Newest first; a comment's writer may delete it. Its
 * history (33d-2) in the same list, each line a sentence, with no Delete.
 */
export default function ObligationComments({ obligationId, comments, history = null, userId }: {
    obligationId: string
    comments: ObligationCommentView[]
    history?: ObligationHistoryView | null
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

    // Comments and history together, newest first; at the same moment, the later one first.
    const items: Item[] = [
        ...(history?.entries ?? []).map(entry => ({ kind: 'history' as const, at: new Date(entry.at).getTime(), entry })),
        ...comments.map(comment => ({ kind: 'comment' as const, at: new Date(comment.createdAt).getTime(), comment })),
    ]
    const newestFirst = items.map((item, i) => ({ item, i })).sort((a, b) => b.item.at - a.item.at || b.i - a.i).map(x => x.item)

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
            {comments.length === 0 && <p className="ui-hint">{t('obligation_comments_none')}</p>}
            {newestFirst.length > 0 && (
                <ol className="ui-notes">
                    {newestFirst.map(item => item.kind === 'comment' ? (
                        <li key={item.comment.id}>
                            <div className="ui-note-head">
                                <strong><bdi>{nameIn(locale, { en: item.comment.authorName, ar: item.comment.authorNameAr })}</bdi></strong>
                                <span className="ui-hint"><SafeDate date={item.comment.createdAt} locale={locale} /></span>
                                {(item.comment.authorId === userId || item.comment.authorSuperAdminId === userId) && (
                                    <Button size="sm" variant="quiet" icon={TrashIcon} onClick={() => setDeleting(item.comment)}>{t('delete')}</Button>
                                )}
                            </div>
                            <p className="ui-note-text" dir="auto">{item.comment.text}</p>
                        </li>
                    ) : (
                        <li key={`history-${item.entry.id}`}>
                            <div className="ui-note-head">
                                {item.entry.who && <strong><bdi>{nameIn(locale, item.entry.who)}</bdi></strong>}
                                <span className="ui-hint"><SafeDate date={item.entry.at} locale={locale} /></span>
                            </div>
                            <p className="ui-note-text ui-hint">
                                {item.entry.sentences.map((sentence, i) => {
                                    const words = sayHistory(sentence, t, locale, history?.people ?? {})
                                    const [before, after] = words.split('{date}')
                                    return (
                                        <Fragment key={i}>
                                            {i > 0 && ' '}
                                            {sentence.kind === 'extended' && after !== undefined
                                                ? <>{before}<SafeDate date={sentence.to} locale={locale} />{after}</>
                                                : words}
                                        </Fragment>
                                    )
                                })}
                            </p>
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
