/**
 * How a stored file is named, and how it's opened (LATER_CHANGES_PLAN.md
 * §7.77). A file keeps the address the upload gave it, in the row that
 * carries it: that names the file, for saving, comparing, removing and the
 * orphan sweep. It's never what a page opens. Every page opens it through
 * Nizmo's own address below, which checks who's asking each time, so a
 * file's address alone opens nothing.
 */

const STORED = "/storage/v1/object/public/app-assets/"

/** Nizmo's own address for the company's people (app/api/files/[...path]/route.ts). */
export const FILES_ROUTE = "/api/files/"

/**
 * How many bytes a stored file has, said as it's sent, so a phone's page can
 * show how much of it has come. A header of Nizmo's own: what's between the
 * server and the phone may drop or change Content-Length.
 */
export const FILE_SIZE_HEADER = "X-File-Size"

/** The client's area's address for its company's logo (app/api/portal/logo/[name]/route.ts). */
export const PORTAL_LOGO_ROUTE = "/api/portal/logo/"

/** What a stored address holds after the bucket's name, or null for any other address. */
function afterBucket(url: string): string | null {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return null
    }
    if (parsed.protocol !== "https:" || !parsed.pathname.startsWith(STORED)) return null
    return parsed.pathname.slice(STORED.length) || null
}

/** Where a page opens this file. An address that isn't a stored file's, such as the client's area's own, is left as it is. */
export function fileHref(url: string): string
export function fileHref(url: string | null | undefined): string | undefined
export function fileHref(url: string | null | undefined): string | undefined {
    if (!url) return undefined
    const path = afterBucket(url)
    return path ? FILES_ROUTE + path : url
}

/** Where the client's area shows its company's logo: null for none, and for one that isn't a stored logo. */
export function portalLogoHref(logoUrl: string | null | undefined): string | null {
    const [, folder, name, ...more] = (logoUrl && afterBucket(logoUrl))?.split("/") ?? []
    return folder === "logos" && name && !more.length ? PORTAL_LOGO_ROUTE + name : null
}

/** A company's logo's own path in the storage, or null for none, and for one that isn't a stored logo. */
export function logoPathOf(logoUrl: string | null | undefined): string | null {
    const file = storedPath((logoUrl && afterBucket(logoUrl))?.split("/"))
    return file?.folder === "logos" ? file.path : null
}

export type StoredPath = { owner: string; folder: string; name: string; path: string }

/** One part of a stored file's path, as uploads write them: a company's id, a folder, a file's name. */
const PART = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/** The path an address asks for: an owner, a folder and a name, or null. */
export function storedPath(parts: readonly string[] | undefined): StoredPath | null {
    if (parts?.length !== 3 || !parts.every(part => PART.test(part))) return null
    const [owner, folder, name] = parts
    return { owner, folder, name, path: parts.join("/") }
}

/** The address the upload gave this path, as the rows carry it; null while the storage's own isn't known. */
export function storedUrl(path: string, storage: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
    if (!storage) return null
    try {
        return new URL(storage).origin + STORED + path
    } catch {
        return null
    }
}
