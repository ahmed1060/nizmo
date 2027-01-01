'use client'

import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '@/context/LanguageContext'
import { FILE_KIND_KEYS, fileKind, shownFileName } from '@/lib/file-kind'
import type { HomeFile } from '@/lib/mobile/home-files'
import { fileSize } from '@/lib/record-files'
import { useDialog } from '@/lib/useDialog'
import { Button } from './Button'

/** What's on the page drawn: an Excel sheet's cells, three to a row, or lines of writing. */
const SHEET_CELLS = 24
const TEXT_LINES = 9

/** Whether the page drawn is a sheet. What Nizmo makes as it's asked for, such as the payroll file, is always Excel, and says so only as it comes. */
function isSheet(name: string | undefined, from: HomeFile['file']['from']): boolean {
    const address = typeof from === 'string' ? new URL(from).pathname : ''
    const kind = fileKind(name, address)
    return kind === 'excel' || kind === 'csv' || (kind === 'file' && !/^\/api\/(files|portal)\//.test(address))
}

/**
 * A file on its way, on an iPhone's home screen (DESIGN.md §5.5; the owner's
 * mockup of 2026-01-02): a small window where the file's own page is written
 * as it comes. Where its size is known, as much is written as has come, and it
 * says how much; otherwise the page is written over and over. One that came
 * too late for its press has Open file, and one that couldn't be had, Try
 * again.
 */
export function FileComing({ now, onOpen, onAgain, onClose }: { now: HomeFile | null; onOpen: () => void; onAgain: () => void; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const dialog = useDialog(now !== null, onClose)
    if (!now) return null

    const { state } = now
    const name = state === 'ready' ? now.ready.name : state === 'coming' ? now.name : now.file.name
    const sheet = isSheet(name, now.file.from)
    const cells = sheet ? SHEET_CELLS : TEXT_LINES
    const sized = state === 'coming' && now.size ? { got: now.got ?? 0, size: now.size } : null
    const title = t(state === 'coming' ? 'file_coming' : state === 'ready' ? 'file_ready' : 'file_not_had')

    return createPortal(
        <div className="ui-dialog-backdrop is-over-modal">
            <div {...dialog.panelProps} className="ui-dialog ui-coming" data-state={sized ? 'sized' : state}>
                <div className="ui-coming-stage" {...(state === 'coming' ? {
                    role: 'progressbar', 'aria-labelledby': dialog.titleId,
                    ...(sized && { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.floor(sized.got / sized.size * 100) }),
                } : { 'aria-hidden': true })}>
                    <span className="ui-coming-page is-under" />
                    <span className="ui-coming-page">
                        <span className={sheet ? 'ui-coming-cells is-sheet' : 'ui-coming-cells'} style={{ ['--written' as string]: sized ? sized.got / sized.size * cells : 0 } as CSSProperties}>
                            {Array.from({ length: cells }, (_, i) => <i key={i} style={{ ['--at' as string]: i } as CSSProperties} />)}
                        </span>
                    </span>
                    <span className="ui-coming-seal">
                        <svg viewBox="0 0 48 48"><path d={state === 'failed' ? 'M24 13v14M24 35v.5' : 'M13 25l8 8 15-17'} /></svg>
                    </span>
                </div>
                <div className="ui-coming-words">
                    <h2 id={dialog.titleId} className="ui-dialog-title">{title}</h2>
                    <p className="ui-coming-name">{name && <bdi>{shownFileName(name)}</bdi>}</p>
                    <p className="ui-coming-detail">
                        {sized && t('file_position').split(/(\{n\}|\{total\})/).map((part, i) => part === '{n}' ? <bdi key={i}>{fileSize(sized.got, locale)}</bdi> : part === '{total}' ? <bdi key={i}>{fileSize(sized.size, locale)}</bdi> : part)}
                        {state === 'ready' && <>{t(FILE_KIND_KEYS[fileKind(now.ready.name)])} · <bdi>{fileSize(now.ready.size, locale)}</bdi></>}
                        {state === 'failed' && t('file_not_had_hint')}
                    </p>
                    {/* How much has come changes many times a second: only what it came to is said out loud. */}
                    <span className="ui-visually-hidden" role="status">{title}</span>
                </div>
                <div className="ui-coming-actions">
                    <Button key="close" onClick={onClose}>{t(state === 'coming' ? 'cancel' : 'close')}</Button>
                    {state === 'ready' && <Button variant="primary" onClick={onOpen}>{t('file_open')}</Button>}
                    {state === 'failed' && <Button variant="primary" onClick={onAgain}>{t('try_again')}</Button>}
                </div>
            </div>
        </div>,
        document.body,
    )
}
