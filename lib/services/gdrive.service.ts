import { BACKUP_FOLDERS, backupsIn, isBackupStamp, type BackupEntry, type DriveItem } from '@/lib/backup-folders'

export type { BackupEntry, BackupFolder } from '@/lib/backup-folders'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files'

/**
 * Lists the Google Drive backup folders directly, for the System Health
 * page's restore picker. Reuses the same OAuth app + refresh token
 * backup.yml's rclone remote already holds — duplicated here as Vercel env
 * vars specifically so this can run from a dashboard request, since rclone
 * itself isn't available in a Vercel serverless function.
 *
 * Read-only: this never touches the actual backup files, only lists them.
 */
export class GDriveService {
    private static async getAccessToken(): Promise<string> {
        const clientId = process.env.GDRIVE_CLIENT_ID
        const clientSecret = process.env.GDRIVE_CLIENT_SECRET
        const tokenJson = process.env.RCLONE_CONFIG_GDRIVE_TOKEN
        if (!clientId || !clientSecret || !tokenJson) {
            throw new Error('GDRIVE_NOT_CONFIGURED')
        }

        let refreshToken: string | undefined
        try {
            refreshToken = JSON.parse(tokenJson).refresh_token
        } catch {
            throw new Error('GDRIVE_NOT_CONFIGURED')
        }
        if (!refreshToken) throw new Error('GDRIVE_NOT_CONFIGURED')

        const res = await fetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: 'refresh_token',
            }),
        })
        if (!res.ok) {
            console.error('[GDriveService] Token refresh failed', res.status, await res.text().catch(() => ''))
            throw new Error('GDRIVE_AUTH_FAILED')
        }
        const data = await res.json()
        if (!data.access_token) {
            console.error('[GDriveService] Token refresh returned no access_token', JSON.stringify(data))
            throw new Error('GDRIVE_AUTH_FAILED')
        }
        return data.access_token as string
    }

    private static async findSubfolderId(accessToken: string, parentId: string, name: string): Promise<string | null> {
        const q = `'${parentId}' in parents and name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
        const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`
        const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
        if (!res.ok) {
            console.error('[GDriveService] Subfolder lookup failed', name, res.status, await res.text().catch(() => ''))
            throw new Error('GDRIVE_LIST_FAILED')
        }
        const data = await res.json()
        return data.files?.[0]?.id ?? null
    }

    private static async listFilesIn(accessToken: string, folderId: string) {
        const q = `'${folderId}' in parents and trashed = false`
        const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,createdTime,modifiedTime)&spaces=drive&pageSize=1000`
        const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
        if (!res.ok) {
            console.error('[GDriveService] File listing failed', folderId, res.status, await res.text().catch(() => ''))
            throw new Error('GDRIVE_LIST_FAILED')
        }
        const data = await res.json()
        return (data.files ?? []) as Array<DriveItem & { id: string }>
    }

    /**
     * Newest first. Each entry is one backup run, found by its dump: in a
     * dated folder (LATER_CHANGES_PLAN.md §7.54), or as a flat file from
     * before it. The assets go with it either way, through the mirror or in
     * the _assets.tar.gz.age beside a flat dump.
     */
    static async listBackups(): Promise<BackupEntry[]> {
        const rootId = process.env.GDRIVE_FOLDER_ID
        if (!rootId) throw new Error('GDRIVE_NOT_CONFIGURED')

        const accessToken = await this.getAccessToken()

        const entries: BackupEntry[] = []
        for (const folder of BACKUP_FOLDERS) {
            const folderId = await this.findSubfolderId(accessToken, rootId, folder)
            if (!folderId) continue // e.g. manual before the button is first pressed

            const items = await this.listFilesIn(accessToken, folderId)
            const inside = new Map<string, DriveItem[]>()
            for (const item of items) {
                if (item.mimeType === 'application/vnd.google-apps.folder' && isBackupStamp(item.name)) {
                    inside.set(item.name, await this.listFilesIn(accessToken, item.id))
                }
            }
            entries.push(...backupsIn(folder, items, (name) => inside.get(name)))
        }

        return entries.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1))
    }
}
