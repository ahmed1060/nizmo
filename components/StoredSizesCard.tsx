'use client'

import { useEffect, useRef, useState } from 'react'
import { ConfirmHealthAction } from '@/components/HealthDialogs'
import { Button, Card, Details } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { countOf } from '@/lib/plural'
import { fileSize } from '@/lib/record-files'
import { addedUp, shrinkOne, tryOne, type Tried } from '@/lib/shrink-stored'
import type { StoredSize } from '@/lib/stored-file-sizes'
import { fetchRetrying } from '@/lib/swr-fetcher'

/**
 * The files already stored, made smaller as new uploads are
 * (LATER_CHANGES_PLAN.md §7.77, PR 5), on System health. A trial first, which
 * changes nothing and can be stopped at any file; then, asked for a word and
 * an authenticator code, those it found, and no others.
 */
const REPLACE_WORD = 'REPLACE'

export default function StoredSizesCard() {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const [running, setRunning] = useState<{ kind: 'trial' | 'replace'; done: number; total: number } | null>(null)
    const [tried, setTried] = useState<Tried[] | null>(null)
    const [asking, setAsking] = useState(false)
    // Stop, or leaving the page: the file under way is the last.
    const stopped = useRef(false)
    useEffect(() => {
        stopped.current = false
        return () => { stopped.current = true }
    }, [])

    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const size = (bytes: number) => fileSize(bytes, locale)
    const files = (n: number) => countOf(t, locale, n, 'files')

    const trial = async () => {
        stopped.current = false
        setTried(null)
        setRunning({ kind: 'trial', done: 0, total: 0 })
        try {
            const res = await fetchRetrying('/api/admin/stored-files')
            const list: StoredSize[] | undefined = res.ok ? (await res.json())?.data?.files : undefined
            if (!list) throw new Error('no list')
            const found: Tried[] = []
            for (const file of list) {
                if (stopped.current) break
                setRunning({ kind: 'trial', done: found.length, total: list.length })
                found.push(await tryOne(file))
            }
            setTried(found)
        } catch {
            showToast(t('maintenance_failed'), 'error')
        } finally {
            setRunning(null)
        }
    }

    const replace = async (these: readonly Tried[]) => {
        setAsking(false)
        stopped.current = false
        let done = 0, saved = 0, failed = 0
        try {
            for (const file of these) {
                if (stopped.current) break
                setRunning({ kind: 'replace', done, total: these.length })
                const bytes = await shrinkOne(file)
                if (bytes === null) failed++
                else { done++; saved += bytes }
            }
        } catch {
            // The code wasn't given: nothing more is replaced.
            showToast(t('maintenance_failed'), 'error')
        } finally {
            setRunning(null)
        }
        if (done) showToast(t('stored_sizes_done').replace('{count}', files(done)).replace('{size}', size(saved)), 'success')
        if (failed) showToast(t('stored_sizes_failed').replace('{count}', files(failed)), 'error')
        // What's left is found by another trial.
        if (done || failed) setTried(null)
    }

    const sums = tried && addedUp(tried)
    const fromTo = (of: { files: number; before: number; after: number }) => t('stored_sizes_from_to')
        .replace('{count}', files(of.files)).replace('{before}', size(of.before)).replace('{after}', size(of.after))

    return (
        <Card title={t('stored_sizes_title')}>
            <p className="ui-card-note">{t('stored_sizes_note')}</p>
            {running && running.total > 0 && (
                <p className="ui-hint" role="status">
                    {t(running.kind === 'trial' ? 'stored_sizes_trying' : 'stored_sizes_replacing').replace('{n}', num(running.done)).replace('{total}', num(running.total))}
                </p>
            )}
            {!running && sums && (sums.smaller.length === 0 && !sums.unread
                ? <p className="ui-hint" role="status">{t('stored_sizes_none')}</p>
                : (
                    <Details items={[
                        { label: t('stored_sizes_tried'), value: <span className="ui-num">{num(tried.length)}</span> },
                        { label: t('stored_sizes_smaller'), value: <span className="ui-num">{num(sums.smaller.length)}</span> },
                        ...(sums.photos.files ? [{ label: t('stored_sizes_photos'), value: fromTo(sums.photos) }] : []),
                        ...(sums.pdfs.files ? [{ label: t('stored_sizes_pdfs'), value: fromTo(sums.pdfs) }] : []),
                        { label: t('stored_sizes_saved'), value: size(sums.saved) },
                        ...(sums.unread ? [{ label: t('stored_sizes_unread'), value: <span className="ui-num">{num(sums.unread)}</span> }] : []),
                    ]} />
                ))}
            <div className="ui-card-actions">
                {running
                    ? <Button onClick={() => { stopped.current = true }}>{t('stored_sizes_stop')}</Button>
                    : <Button onClick={() => { void trial() }}>{t('stored_sizes_try')}</Button>}
                {!running && !!sums?.smaller.length && <Button variant="danger" onClick={() => setAsking(true)}>{t('stored_sizes_replace')}</Button>}
            </div>
            {asking && sums && (
                <ConfirmHealthAction title={t('stored_sizes_question')} word={REPLACE_WORD} danger busy={false}
                    body={t('stored_sizes_question_body').replace('{count}', files(sums.smaller.length)).replace('{size}', size(sums.saved))}
                    confirmLabel={t('stored_sizes_replace')} onConfirm={() => { void replace(sums.smaller) }} onCancel={() => setAsking(false)} />
            )}
        </Card>
    )
}
