import { ATTACHMENTS_FOLDER } from "@/lib/attachment-files"
import { HANDOVER_FOLDER } from "@/lib/cash-advances"
import { RECORD_FILES_FOLDER } from "@/lib/record-files"
import { RECEIPTS_FOLDER } from "@/lib/task-costs"

/**
 * Files stored before they were made smaller as they're uploaded
 * (LATER_CHANGES_PLAN.md §7.77, PR 5), and which of them can be now: photos
 * and PDFs people attached. Each keeps its place, so nothing that refers to
 * it changes, which is why only a JPEG is: another photo would come back as
 * one under a name that says otherwise. Logos, people's photos and templates
 * are never touched.
 */
const FOLDERS = new Set([ATTACHMENTS_FOLDER, RECORD_FILES_FOLDER, RECEIPTS_FOLDER, HANDOVER_FOLDER])

/** What lib/smaller-file.ts leaves as it is anyway. */
export const WORTH_A_LOOK_BYTES = 300 * 1024

export type StoredSize = { path: string; size: number }

/** Whether a stored file is one that could be made smaller: `<owner>/<folder>/<name>`, by its folder, kind and size. */
export function mayShrink({ path, size }: StoredSize): boolean {
    const parts = path.split("/")
    return parts.length === 3 && FOLDERS.has(parts[1]) && !parts.includes("..") && /^[^.].*\.(?:jpe?g|pdf)$/i.test(parts[2]) && size > WORTH_A_LOOK_BYTES
}

/** Whether what's sent in a file's place is of its kind, whole, and at least a tenth smaller. */
export function fitsInPlace(path: string, before: number, bytes: Uint8Array): boolean {
    if (bytes.length === 0 || bytes.length > before * 0.9) return false
    const text = (from: number, to?: number) => String.fromCharCode(...bytes.subarray(from, to))
    if (/\.pdf$/i.test(path)) return text(0, 5) === "%PDF-" && text(Math.max(0, bytes.length - 1024)).includes("%%EOF")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
}
