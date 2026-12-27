import type { TranslationKey } from '@/lib/translations'
import { FILES_ROUTE } from '@/lib/stored-files'

/**
 * How a file's name is shown (LATER_CHANGES_PLAN.md §7.77; DESIGN.md §5.5,
 * Files): without its extension, with its type said in words beside it. What's
 * saved, and what a download is named, keep the extension, so the device knows
 * what opens it.
 */
export type FileKind = 'photo' | 'pdf' | 'word' | 'excel' | 'powerpoint' | 'csv' | 'text' | 'file'

const KINDS: Record<string, FileKind> = {
    jpg: 'photo', jpeg: 'photo', png: 'photo', gif: 'photo', webp: 'photo', heic: 'photo', heif: 'photo',
    pdf: 'pdf',
    doc: 'word', docx: 'word',
    xls: 'excel', xlsx: 'excel',
    ppt: 'powerpoint', pptx: 'powerpoint',
    csv: 'csv',
    txt: 'text',
}

export const FILE_KIND_KEYS: Record<FileKind, TranslationKey> = {
    photo: 'file_kind_photo', pdf: 'file_kind_pdf', word: 'file_kind_word', excel: 'file_kind_excel',
    powerpoint: 'file_kind_powerpoint', csv: 'file_kind_csv', text: 'file_kind_text', file: 'file_kind_file',
}

/** The kind an extension at the end of this name, or address, says; null for none it knows. */
function kindIn(name: string | null | undefined): FileKind | null {
    const ext = /\.([a-z0-9]+)$/i.exec((name ?? '').split(/[?#]/)[0].trim())?.[1].toLowerCase()
    return (ext && Object.hasOwn(KINDS, ext) && KINDS[ext]) || null
}

/** A file's kind, from the first of these that says: its name, then where it is. */
export function fileKind(...names: (string | null | undefined)[]): FileKind {
    for (const name of names) {
        const kind = kindIn(name)
        if (kind) return kind
    }
    return 'file'
}

/** A file's name as it's shown: "Invoice.pdf" as "Invoice". A name that's only an extension, or ends in one no kind has, stays. */
export function shownFileName(name: string): string {
    if (!kindIn(name)) return name
    return name.trim().replace(/\.[a-z0-9]+$/i, '').trim() || name
}

/** Whether a name is the one an upload was stored under, which tasks kept in place of the file's own until §7.77. */
export function isStoredName(name: string): boolean {
    return /^\d{13}-[a-z0-9]*\.[a-z0-9]+$/i.test(name)
}

/** An attachment's own name, or its place among the others, "Attachment 2", where all that was kept is its stored one. */
export function nameOr(name: string | null | undefined, numbered: string, place: number, locale: string): string {
    return name && !isStoredName(name) ? name : numbered.replace('{n}', place.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))
}

/** Whether Nizmo sends it itself, to a page, the client's area or a phone. */
const fromNizmo = (href: string) => href.startsWith(FILES_ROUTE) || href.startsWith('/api/portal/')

/** How a saved file opens: a photo or a PDF in the window inside Nizmo, any other as a download, and another address in a tab. */
export function fileOpens(href: string, kind: FileKind): 'window' | 'download' | 'tab' {
    if (!fromNizmo(href)) return 'tab'
    return kind === 'photo' || kind === 'pdf' ? 'window' : 'download'
}

/** What a download is named: with the extension its stored file has, where its name is words such as Receipt; or a PDF's, where only what sends it knows it's one. */
export function downloadName(name: string, href: string, kind?: FileKind): string {
    if (kindIn(name)) return name
    return name + (/\.[a-z0-9]+$/i.exec(href.split(/[?#]/)[0])?.[0] ?? (kind === 'pdf' ? '.pdf' : ''))
}
