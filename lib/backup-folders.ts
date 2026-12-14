/**
 * The Drive layout the backup workflow writes (LATER_CHANGES_PLAN.md §7.54).
 * Each run gets a folder named for its Cairo date and time, such as
 * daily/2026-12-23_0317, holding the dump and what changed in the bucket.
 * Backups from before §7.54 are flat files, such as
 * daily/nizmo_2026-11-23_0807_auto_db.sql.gz.age, and are still listed and
 * restored until they age out.
 */
export const BACKUP_FOLDERS = ['daily', 'weekly', 'monthly', 'manual'] as const
export type BackupFolder = (typeof BACKUP_FOLDERS)[number]

const STAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{4}$/
const BASE_NAME_RE = /^[A-Za-z0-9_-]+$/
export const DB_SUFFIX = '_db.sql.gz.age'

/** A dated run folder, such as 2026-12-23_0317. */
export function isBackupStamp(name: string): boolean {
    return STAMP_RE.test(name)
}

/**
 * A folder and name the restore workflow will accept. The workflow checks
 * the same again, since anybody's dispatch reaches it, but a request the
 * dashboard sends should never be one it turns away.
 */
export function isRestoreTarget(folder: unknown, baseName: unknown): folder is BackupFolder {
    return (
        typeof folder === 'string' &&
        (BACKUP_FOLDERS as readonly string[]).includes(folder) &&
        typeof baseName === 'string' &&
        BASE_NAME_RE.test(baseName)
    )
}

export type DriveItem = { name: string; mimeType?: string; size?: string; createdTime?: string; modifiedTime?: string }
export type BackupEntry = { folder: BackupFolder; baseName: string; sizeBytes: number; modifiedTime: string }

const DRIVE_FOLDER = 'application/vnd.google-apps.folder'

/**
 * One folder's backups from its listing: a flat dump file is a backup from
 * before §7.54; a dated subfolder is one only when its own listing (from
 * `inside`) holds a dump. A dated folder without one, as a pre-restore
 * snapshot leaves in daily, is not a backup to offer.
 */
export function backupsIn(
    folder: BackupFolder,
    items: DriveItem[],
    inside: (name: string) => DriveItem[] | undefined
): BackupEntry[] {
    const entries: BackupEntry[] = []
    for (const item of items) {
        if (item.mimeType === DRIVE_FOLDER) {
            if (!isBackupStamp(item.name)) continue
            const dump = (inside(item.name) ?? []).find((f) => f.name.endsWith(DB_SUFFIX))
            if (!dump) continue
            entries.push({
                folder,
                baseName: item.name,
                sizeBytes: Number(dump.size || 0),
                modifiedTime: dump.modifiedTime || dump.createdTime || '',
            })
        } else if (item.name.endsWith(DB_SUFFIX)) {
            entries.push({
                folder,
                baseName: item.name.slice(0, -DB_SUFFIX.length),
                sizeBytes: Number(item.size || 0),
                modifiedTime: item.modifiedTime || item.createdTime || '',
            })
        }
    }
    return entries
}
