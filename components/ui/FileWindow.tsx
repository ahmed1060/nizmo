'use client'

import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { ArrowSquareOutIcon, CaretLeftIcon, CaretRightIcon, DownloadSimpleIcon, FilePdfIcon, MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { dateTimeText } from '@/lib/calendar-text'
import { downloadName, FILE_KIND_KEYS, fileKind, fileOpens, shownFileName, type FileKind } from '@/lib/file-kind'
import { fileSize } from '@/lib/record-files'
import { fileHref } from '@/lib/stored-files'
import { focusables } from '@/lib/focus-trap'
import { giveToApp } from '@/lib/mobile/files'
import { useDialog } from '@/lib/useDialog'
import { Button, IconButton } from './Button'
import { Icon } from './Icon'

/**
 * A photo or a PDF, opened inside Nizmo (DESIGN.md §5.5, A file's window;
 * LATER_CHANGES_PLAN.md §7.77) over the page it was opened from, which is
 * where closing it returns to. Its name and type, who attached it where
 * that's known, zoom for a photo, Download, and the files beside it, one at
 * a time. Over any other dialog, as a record's or a review's.
 */
export type WindowFile = { href: string; name: string; kind: FileKind; size?: number; by?: string; on?: string }

const ZOOM_MAX = 5
const ZOOM_STEP = 0.5

/** Whether this browser shows a PDF inside a page: a phone's shows its first page alone, or nothing, so it gets a button there. */
function showsPdf(): boolean {
    if (navigator.pdfViewerEnabled === false) return false
    return !window.matchMedia('(max-width: 767px), (hover: none) and (pointer: coarse)').matches
}

export function FileWindow({ files, start, onClose }: { files: readonly WindowFile[]; start: number; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const dialog = useDialog(true, onClose)
    const [at, setAt] = useState(start)
    const [zoom, setZoom] = useState(1)
    // Asked once: it only ever opens at a press, in a browser.
    const [pdfHere] = useState(showsPdf)
    const file = files[at]
    const photo = file.kind === 'photo'
    const number = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')

    const go = (to: number) => {
        if (to < 0 || to >= files.length) return
        setAt(to)
        setZoom(1)
    }
    const zoomBy = (by: number) => { if (photo) setZoom(z => Math.min(ZOOM_MAX, Math.max(1, z + by))) }

    const onKeyDown = (e: KeyboardEvent) => {
        dialog.panelProps.onKeyDown(e)
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
        if (e.key === '+' || e.key === '=') zoomBy(ZOOM_STEP)
        else if (e.key === '-') zoomBy(-ZOOM_STEP)
        // Zoomed in, the arrows move over the photo, as they scroll anything.
        else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && zoom === 1) go(at + ((e.key === 'ArrowLeft') === (locale === 'ar') ? 1 : -1))
    }

    const when = file.on ? dateTimeText(file.on, locale) : null
    // Said as one line with what's known: nobody, or no time, for older files.
    const attached = file.by && when ? t('file_attached_by_on') : file.by ? t('file_attached_by') : when ? t('file_attached_on') : null

    return createPortal(
        // Nothing pressed in here reaches what it was opened from, such as a row that opens as it's pressed.
        <div className="ui-dialog-backdrop is-over-modal ui-file-window-backdrop" onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }}>
            <div {...dialog.panelProps} onKeyDown={onKeyDown} className="ui-dialog ui-file-window">
                <div className="ui-file-window-head">
                    <div className="ui-file-window-name">
                        <h2 id={dialog.titleId} className="ui-dialog-title"><bdi>{shownFileName(file.name)}</bdi></h2>
                        <p>
                            <span className="ui-badge ui-badge-neutral">{t(FILE_KIND_KEYS[file.kind])}</span>
                            {attached && <span>{attached.split(/(\{name\}|\{date\})/).map((part, i) => part === '{name}' ? <bdi key={i}>{file.by}</bdi> : part === '{date}' ? <bdi key={i}>{when}</bdi> : part)}</span>}
                            {file.size ? <bdi className="ui-file-size">{fileSize(file.size, locale)}</bdi> : null}
                        </p>
                    </div>
                    <div className="ui-file-window-tools">
                        {photo && <>
                            <IconButton icon={MagnifyingGlassMinusIcon} label={t('file_zoom_out')} disabled={zoom <= 1} onClick={() => zoomBy(-ZOOM_STEP)} />
                            <span className="ui-file-window-zoom" role="status">{zoom.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { style: 'percent' })}</span>
                            <IconButton icon={MagnifyingGlassPlusIcon} label={t('file_zoom_in')} disabled={zoom >= ZOOM_MAX} onClick={() => zoomBy(ZOOM_STEP)} />
                        </>}
                        <a className="ui-btn ui-btn-secondary" href={file.href} download={downloadName(file.name, file.href, file.kind)}><Icon icon={DownloadSimpleIcon} />{t('file_download')}</a>
                    </div>
                    <button type="button" className="ui-btn ui-btn-quiet ui-dialog-close" aria-label={t('close')} onClick={onClose}><Icon icon={XIcon} size={20} /></button>
                </div>
                <div className="ui-file-window-stage">
                    {photo
                        ? <PhotoView key={file.href} href={file.href} name={shownFileName(file.name)} zoom={zoom} onZoom={setZoom} />
                        : pdfHere
                            ? (
                                <>
                                    <iframe key={file.href} src={file.href} title={shownFileName(file.name)} />
                                    {/* Tab out of the viewer isn't told to the dialog: with nothing after it here, this sends it round to the start. */}
                                    {files.length === 1 && <span className="ui-file-window-end" tabIndex={0} aria-hidden="true" onFocus={e => { focusables(e.currentTarget.closest('.ui-file-window')!)[0]?.focus() }} />}
                                </>
                            )
                            : (
                                <div className="ui-file-window-away">
                                    <Icon icon={FilePdfIcon} size={56} />
                                    <a className="ui-btn ui-btn-primary" href={file.href} target="_blank" rel="noopener noreferrer" data-open-name={downloadName(file.name, file.href, file.kind)}>
                                        <Icon icon={ArrowSquareOutIcon} />{t('file_open')}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span>
                                    </a>
                                </div>
                            )}
                </div>
                {files.length > 1 && (
                    <div className="ui-file-window-foot">
                        <Button size="sm" disabled={at === 0} onClick={() => go(at - 1)}><Icon icon={locale === 'ar' ? CaretRightIcon : CaretLeftIcon} size={16} />{t('file_previous')}</Button>
                        <span role="status">{t('file_position').replace('{n}', number(at + 1)).replace('{total}', number(files.length))}</span>
                        <Button size="sm" disabled={at === files.length - 1} onClick={() => go(at + 1)}>{t('file_next')}<Icon icon={locale === 'ar' ? CaretLeftIcon : CaretRightIcon} size={16} /></Button>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    )
}

/** The photo, whole in its space, or closer: zoomed about what's in the middle, moved by scrolling, a finger, or the mouse held down. */
function PhotoView({ href, name, zoom, onZoom }: { href: string; name: string; zoom: number; onZoom: (zoom: number) => void }) {
    const { t } = useLanguage()
    const pan = useRef<HTMLDivElement>(null)
    const middle = useRef({ x: 0.5, y: 0.5 })
    const held = useRef<{ x: number; y: number } | null>(null)
    const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
    const [space, setSpace] = useState<{ width: number; height: number } | null>(null)
    const [failed, setFailed] = useState(false)

    useEffect(() => {
        const box = pan.current
        if (!box) return
        const measure = () => setSpace({ width: box.offsetWidth, height: box.offsetHeight })
        measure()
        const watch = new ResizeObserver(measure)
        watch.observe(box)
        return () => watch.disconnect()
    }, [])

    // Whole in its space at 100%, and never blown up to fill it.
    const width = natural && space ? Math.floor(natural.width * Math.min(space.width / natural.width, space.height / natural.height, 1) * zoom) : undefined

    useLayoutEffect(() => {
        const box = pan.current
        if (!box || !width) return
        box.scrollLeft = box.scrollWidth * middle.current.x - box.clientWidth / 2
        box.scrollTop = box.scrollHeight * middle.current.y - box.clientHeight / 2
    }, [width])

    const keepMiddle = () => {
        const box = pan.current
        if (box) middle.current = { x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth, y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight }
    }
    const down = (e: PointerEvent<HTMLDivElement>) => {
        if (zoom === 1 || e.pointerType !== 'mouse' || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        held.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop }
    }
    const move = (e: PointerEvent<HTMLDivElement>) => {
        if (!held.current) return
        e.currentTarget.scrollLeft = held.current.x - e.clientX
        e.currentTarget.scrollTop = held.current.y - e.clientY
    }
    const up = () => { held.current = null }

    if (failed) return <p className="ui-file-window-away" role="alert">{t('file_not_opened')}</p>
    return (
        <div ref={pan} className="ui-file-window-pan" dir="ltr" tabIndex={0} role="group" aria-label={name} data-zoomed={zoom > 1 || undefined} aria-busy={!natural || undefined}
            onScroll={keepMiddle} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            onDoubleClick={() => onZoom(zoom > 1 ? 1 : 2.5)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- as Avatar's: next/image would ask for it with no session */}
            <img src={href} alt={name} draggable={false} style={{ width }}
                onLoad={e => setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} onError={() => setFailed(true)} />
        </div>
    )
}

/** The window, for something other than a link that opens it, such as a row's menu: what opens it, and where it's drawn. */
export function useFileWindow() {
    const [shown, setShown] = useState<{ files: readonly WindowFile[]; start: number } | null>(null)
    return {
        openFiles: (files: readonly WindowFile[], start = 0) => setShown({ files, start }),
        /** One saved file, by its saved address: in the window, or in a tab where the window doesn't show its kind. */
        openFile: (url: string, name: string) => {
            const href = fileHref(url), kind = fileKind(name, href), opens = fileOpens(href, kind)
            if (opens === 'window') return setShown({ files: [{ href, name, kind }], start: 0 })
            // Inside the app the phone saves it: its web view would send it to a browser, which has no session.
            // On an iPhone's home screen it's the share sheet's, which closes back to this page.
            if (opens === 'download' && giveToApp({ from: new URL(href, window.location.href).href, name: downloadName(name, href, kind), save: true })) return
            window.open(href, '_blank', 'noopener,noreferrer')
        },
        fileWindow: shown && <FileWindow files={shown.files} start={shown.start} onClose={() => setShown(null)} />,
    }
}

const windowFileOf = (link: HTMLAnchorElement): WindowFile => {
    const { fileName = '', fileKind: kind = 'file', fileSize: size, fileBy: by, fileOn: on } = link.dataset
    return { href: link.getAttribute('href') ?? '', name: fileName, kind: kind as FileKind, size: Number(size) || undefined, by, on }
}

/**
 * A link to a saved file: a photo or a PDF opens in the window, with the
 * others of the same group of chips beside it, and any other file is
 * downloaded under its own name. It stays a link, so it can still be opened
 * in a tab the browser's own ways. Its kind is given where neither its name
 * nor its address says it.
 */
export function FileLink({ href, name, kind: given, size, by, on, className, children }: {
    href: string; name: string; kind?: FileKind; size?: number; by?: string; on?: string; className?: string; children: ReactNode
}) {
    const { t } = useLanguage()
    const { openFiles, fileWindow } = useFileWindow()
    const address = fileHref(href)
    const kind = given ?? fileKind(name, address)
    const opens = fileOpens(address, kind)
    if (opens === 'download') return <a href={address} download={downloadName(name, address, kind)} className={className}>{children}</a>
    if (opens === 'tab') {
        return <a href={address} target="_blank" rel="noopener noreferrer" className={className}>{children}<span className="ui-visually-hidden">{t('ui_opens_new_tab')}</span></a>
    }
    const press = (e: MouseEvent<HTMLAnchorElement>) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        const link = e.currentTarget
        const beside = [...(link.closest('.ui-files')?.querySelectorAll<HTMLAnchorElement>('a[data-file-name]') ?? [])]
        const links = beside.length ? beside : [link]
        openFiles(links.map(windowFileOf), Math.max(0, links.indexOf(link)))
    }
    return (
        <>
            <a href={address} target="_blank" rel="noopener noreferrer" className={className} aria-haspopup="dialog" onClick={press}
                data-file-name={name} data-file-kind={kind} data-file-size={size || undefined} data-file-by={by || undefined} data-file-on={on || undefined}>
                {children}
            </a>
            {fileWindow}
        </>
    )
}
