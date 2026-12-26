'use client'

import { useRef, useState, type ReactNode } from 'react'
import { FileIcon, ImageIcon, PaperclipIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { fileSize } from '@/lib/record-files'
import { FILE_KIND_KEYS, fileKind, shownFileName, type FileKind } from '@/lib/file-kind'
import { FileLink } from './FileWindow'
import { Icon } from './Icon'

/**
 * Files (DESIGN.md §5.5): a chip per file, picked or saved, and the button
 * that picks them. A chip has the file's name with no extension, and under it
 * its type and its size, where that's known. A saved file's chip opens it: a
 * photo or a PDF in the window inside Nizmo (FileWindow.tsx), with who
 * attached it and when, where they're given. Its type is given where neither
 * its name nor its address says it. A chip's remove button is named for its
 * file.
 */
export function FileChip({ name, kind: given, size, href, by, on, onRemove }: { name: string; kind?: FileKind; size?: number; href?: string; by?: string; on?: string; onRemove?: () => void }) {
    const { t, locale } = useLanguage()
    const kind = given ?? fileKind(name, href)
    const shown = shownFileName(name)
    const inside = (
        <>
            <Icon icon={kind === 'photo' ? ImageIcon : FileIcon} size={20} />
            <span className="ui-file-text">
                <span className="ui-file-name">{shown}</span>
                <span className="ui-file-about">
                    <span className="ui-badge ui-badge-neutral">{t(FILE_KIND_KEYS[kind])}</span>
                    {size ? <span className="ui-file-size">{fileSize(size, locale)}</span> : null}
                </span>
            </span>
        </>
    )
    return (
        <span className="ui-file">
            {href
                ? <FileLink href={href} name={name} kind={kind} size={size} by={by} on={on} className="ui-file-open">{inside}</FileLink>
                : <span className="ui-file-open">{inside}</span>}
            {onRemove && (
                <button type="button" className="ui-file-remove" onClick={onRemove} aria-label={t('ui_remove_file').replace('{name}', shown)} title={t('ui_remove_file').replace('{name}', shown)}>
                    <Icon icon={XIcon} size={16} />
                </button>
            )}
        </span>
    )
}

/** Chips in a row that wraps. */
export function FileChips({ label, children }: { label: string; children: ReactNode }) {
    return <div className="ui-files" role="group" aria-label={label}>{children}</div>
}

/**
 * "Attach files": a secondary button that opens the file picker, and, on
 * computers, a place to drop files. `hint` says which kinds and how large.
 * With `multiple` off, it picks one, such as a cost's receipt.
 */
export function FilePicker({ label, hint, accept, onFiles, disabled = false, multiple = true }: {
    label: string
    hint: ReactNode
    accept: string
    onFiles: (files: File[]) => void
    disabled?: boolean
    multiple?: boolean
}) {
    const input = useRef<HTMLInputElement>(null)
    const [over, setOver] = useState(false)
    return (
        <div
            className="ui-file-drop"
            data-over={over || undefined}
            // A drop is always taken here, so a file dropped while it's
            // disabled isn't opened by the browser in place of the page.
            onDragOver={e => {
                e.preventDefault()
                if (disabled) e.dataTransfer.dropEffect = 'none'
                else setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={e => {
                e.preventDefault()
                setOver(false)
                if (!disabled) onFiles([...e.dataTransfer.files].slice(0, multiple ? undefined : 1))
            }}
        >
            <button type="button" className="ui-btn ui-btn-secondary" onClick={() => input.current?.click()} disabled={disabled}>
                <Icon icon={PaperclipIcon} size={18} />
                {label}
            </button>
            <span className="ui-hint">{hint}</span>
            <input
                ref={input}
                type="file"
                multiple={multiple}
                accept={accept}
                className="ui-visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={e => {
                    onFiles([...(e.target.files ?? [])])
                    e.target.value = ''
                }}
            />
        </div>
    )
}
