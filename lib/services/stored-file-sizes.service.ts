import { fitsInPlace, mayShrink, type StoredSize } from "@/lib/stored-file-sizes"
import { supabase } from "@/lib/storage"
import { storedPath } from "@/lib/stored-files"
import { AuditLogService } from "./audit-log.service"
import { MaintenanceService } from "./maintenance.service"

/**
 * The files already stored, made smaller (LATER_CHANGES_PLAN.md §7.77, PR 5).
 * The making is the Super Admin's browser's, by what makes a new upload
 * smaller; this lists what can be, and puts one back in its place.
 */

/** The ones in use that could be made smaller, the largest first, and all there is beside them. */
export async function storedFilesToShrink(): Promise<{ files: StoredSize[]; total: { files: number; bytes: number } }> {
    const all = (await MaintenanceService.listAllAssets()).map(({ name, size }) => ({ path: name, size }))
    const used = await MaintenanceService.collectReferencedPaths()
    return {
        files: all.filter(file => mayShrink(file) && used.has(file.path)).sort((a, b) => b.size - a.size),
        total: { files: all.length, bytes: all.reduce((sum, file) => sum + file.size, 0) },
    }
}

/** A stored file's size now, or null where it isn't there. */
async function sizeOf(path: string): Promise<number | null> {
    const at = path.lastIndexOf("/")
    const { data, error } = await supabase.storage.from("app-assets").list(path.slice(0, at), { limit: 100, search: path.slice(at + 1) })
    if (error) throw error
    const file = (data as { name: string; metadata?: { size?: number } }[] | null)?.find(f => f.name === path.slice(at + 1))
    return file ? Number(file.metadata?.size ?? 0) : null
}

/**
 * Puts a smaller one in a stored file's place, at the same address. `before`
 * is the size of the one it was made from: refused where it isn't that any
 * more, or what's sent isn't its kind or isn't smaller. The one there was is
 * gone from storage, and only in the backups. In the audit log, one each.
 */
export async function replaceWithSmaller(superAdminId: string, path: string, before: number, bytes: Uint8Array): Promise<void> {
    if (!storedPath(path.split("/")) || !mayShrink({ path, size: before }) || !fitsInPlace(path, before, bytes)) throw new Error("STORED_FILE_INVALID")
    if (await sizeOf(path) !== before) throw new Error("STORED_FILE_CHANGED")
    const { error } = await supabase.storage.from("app-assets").upload(path, bytes, {
        contentType: /\.pdf$/i.test(path) ? "application/pdf" : "image/jpeg",
        upsert: true,
    })
    if (error) throw error
    await AuditLogService.log("SHRINK_STORED_FILE", "SYSTEM", "MAINTENANCE", { superAdminId, details: { file: path, bytesBefore: before, bytesAfter: bytes.length } })
}
