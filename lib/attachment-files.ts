import { normalizeJsonInput } from "@/lib/json-input"
import { ownFilePath } from "@/lib/record-files"

/**
 * The files attached to a task or an obligation. A task holds them as JSON,
 * an obligation as a string of it; each is { url, name, … }, and older ones
 * a bare address or a single file.
 */

/** The upload route's folder for them: what an upload that names none goes to. */
export const ATTACHMENTS_FOLDER = "misc"

/** The longest name kept of a file: what most devices let one have. */
export const ATTACHMENT_NAME_MAX = 255

export type AttachedFile = { url: string; name?: string }

const listOf = (raw: unknown): unknown[] => {
    const value = normalizeJsonInput(raw)
    return value === null || value === undefined || value === "" ? [] : Array.isArray(value) ? value : [value]
}

function one(item: unknown): AttachedFile | null {
    if (typeof item === "string") return item ? { url: item } : null
    const { url, name } = (item ?? {}) as { url?: unknown; name?: unknown }
    return typeof url === "string" && url ? { url, ...(typeof name === "string" && name ? { name } : {}) } : null
}

/** What a task's or an obligation's column holds, whichever shape. */
export function attachmentsIn(stored: unknown): AttachedFile[] {
    return listOf(stored).map(one).filter((f): f is AttachedFile => f !== null)
}

/**
 * Refuses an attachment that isn't a file uploaded here for this company's
 * work (LATER_CHANGES_PLAN.md §7.77): a link to another site, another
 * company's file, or another folder's, such as a record's or a receipt. The
 * task or obligation it's on is what opens it, and removes it. A Super
 * Admin's own uploads are attached only by one. One it already has stays,
 * whoever saves it.
 */
export function checkAttachments(sent: unknown, companyId: string | null | undefined, superAdmin: boolean, had?: unknown): void {
    const kept = new Set(attachmentsIn(had).map(f => f.url))
    for (const item of listOf(sent)) {
        const file = one(item)
        if (file && kept.has(file.url)) continue
        const path = file && ownFilePath(file.url, companyId ?? "platform", ATTACHMENTS_FOLDER)
        if (!path || (path.startsWith("platform/") && !superAdmin)) throw new Error("ATTACHMENT_INVALID")
    }
}
