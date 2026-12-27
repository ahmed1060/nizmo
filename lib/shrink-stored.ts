import type { PdfStays } from '@/lib/pdf-stays'
import { pdfStays, smallerFile } from '@/lib/smaller-file'
import type { StoredSize } from '@/lib/stored-file-sizes'
import { fetchRetrying } from '@/lib/swr-fetcher'

/**
 * The files already stored, tried and made smaller in the Super Admin's
 * browser (LATER_CHANGES_PLAN.md §7.77, PR 5), one at a time: what a trial
 * found is numbers alone, so a long one holds no files.
 */
const ROUTE = '/api/admin/stored-files'

export type Tried = StoredSize & {
    /** Its size once smaller; the size it has where it would stay; null where it couldn't be opened. */
    after: number | null
}

async function opened({ path }: StoredSize): Promise<File> {
    const res = await fetchRetrying(`${ROUTE}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new File([await res.blob()], path.slice(path.lastIndexOf('/') + 1))
}

/** A stored file, and what it would be: the same file where it would stay as it is. */
async function made(file: StoredSize): Promise<{ stored: File; smaller: File }> {
    const stored = await opened(file)
    return { stored, smaller: await smallerFile(stored) }
}

/** What one would become. Changes nothing. */
export async function tryOne(file: StoredSize): Promise<Tried> {
    try {
        const { stored, smaller } = await made(file)
        // Its size as it was opened, should the list's be old.
        return { ...file, size: stored.size, after: smaller.size }
    } catch {
        return { ...file, after: null }
    }
}

/** Puts one's smaller version in its place: how many bytes it saved, or null where it stayed as it was. Throws where the Super Admin didn't confirm. */
export async function shrinkOne(file: StoredSize): Promise<number | null> {
    let res: Response
    let saved: number
    try {
        const { stored, smaller } = await made(file)
        if (smaller === stored) return null
        saved = stored.size - smaller.size
        const form = new FormData()
        form.append('path', file.path)
        form.append('before', String(stored.size))
        form.append('file', smaller)
        res = await fetch(ROUTE, { method: 'PUT', body: form })
    } catch {
        return null
    }
    if (res.status === 403) throw new Error('NOT_CONFIRMED')
    return res.ok ? saved : null
}

const isPdf = (file: StoredSize) => /\.pdf$/i.test(file.path)

/** A trial, added up: those that would become smaller, by kind, and the rest. */
export function addedUp(tried: readonly Tried[]) {
    const smaller = tried.filter(file => file.after !== null && file.after <= file.size * 0.9)
    const sum = (files: readonly Tried[]) => ({
        files: files.length,
        before: files.reduce((total, file) => total + file.size, 0),
        after: files.reduce((total, file) => total + (file.after ?? file.size), 0),
    })
    const all = sum(smaller)
    return {
        smaller, saved: all.before - all.after,
        photos: sum(smaller.filter(file => !isPdf(file))), pdfs: sum(smaller.filter(isPdf)),
        unread: tried.filter(file => file.after === null).length,
    }
}

/** How many PDFs are looked at to say why they stay: enough to see what's common, without downloading them all again. */
export const PDFS_LOOKED_AT = 100

/** Some of the stored PDFs, evenly from the largest to the smallest, as the list has them. */
export function somePdfs(files: readonly StoredSize[], most: number = PDFS_LOOKED_AT): StoredSize[] {
    const pdfs = files.filter(isPdf)
    if (pdfs.length <= most) return pdfs
    return Array.from({ length: most }, (_, i) => pdfs[Math.floor((i + 0.5) * pdfs.length / most)])
}

export type Looked = StoredSize & {
    /** Why it would stay as it is; null where it would become smaller. */
    stays: PdfStays | 'unread' | null
}

/** Why a stored PDF would stay as it is. Changes nothing. */
export async function lookAtPdf(file: StoredSize): Promise<Looked> {
    try {
        const stored = await opened(file)
        return { ...file, size: stored.size, stays: await pdfStays(stored) }
    } catch {
        return { ...file, stays: 'unread' }
    }
}

/** Each reason, with its files and their size, the one that holds the most first. */
export function reasonsOf(looked: readonly Looked[]) {
    const by = new Map<Looked['stays'], { stays: Looked['stays']; files: number; bytes: number }>()
    for (const { stays, size } of looked) {
        const sum = by.get(stays) ?? { stays, files: 0, bytes: 0 }
        by.set(stays, { stays, files: sum.files + 1, bytes: sum.bytes + size })
    }
    return [...by.values()].sort((a, b) => b.bytes - a.bytes)
}
