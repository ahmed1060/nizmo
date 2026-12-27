import { smallerFile } from '@/lib/smaller-file'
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

/** A stored file, and what it would be: the same file where it would stay as it is. */
async function made({ path }: StoredSize): Promise<{ stored: File; smaller: File }> {
    const res = await fetchRetrying(`${ROUTE}/${path}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const stored = new File([await res.blob()], path.slice(path.lastIndexOf('/') + 1))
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
