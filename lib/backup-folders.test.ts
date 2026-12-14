import { describe, expect, it } from 'vitest'
import { backupsIn, isBackupStamp, isRestoreTarget, type DriveItem } from './backup-folders'

const FOLDER = 'application/vnd.google-apps.folder'

describe('backup folders (§7.54)', () => {
    it('reads a dated run folder by the dump inside it', () => {
        const items: DriveItem[] = [{ name: '2026-12-23_0317', mimeType: FOLDER, modifiedTime: '2026-12-23T01:20:00Z' }]
        const inside = () => [
            { name: 'nizmo_2026-12-23_0317_auto_db.sql.gz.age', size: '1200', modifiedTime: '2026-12-23T01:18:00Z' },
            { name: 'manifest.json', size: '40' },
        ]
        expect(backupsIn('daily', items, inside)).toEqual([
            { folder: 'daily', baseName: '2026-12-23_0317', sizeBytes: 1200, modifiedTime: '2026-12-23T01:18:00Z' },
        ])
    })

    it('still lists flat backups from before the mirror', () => {
        const items: DriveItem[] = [
            { name: 'nizmo_2026-11-23_0807_auto_db.sql.gz.age', size: '900', modifiedTime: '2026-11-23T06:08:00Z' },
            { name: 'nizmo_2026-11-23_0807_auto_assets.tar.gz.age', size: '5' },
        ]
        expect(backupsIn('weekly', items, () => undefined)).toEqual([
            { folder: 'weekly', baseName: 'nizmo_2026-11-23_0807_auto', sizeBytes: 900, modifiedTime: '2026-11-23T06:08:00Z' },
        ])
    })

    it('leaves out a dated folder with no dump, as a pre-restore snapshot leaves', () => {
        const items: DriveItem[] = [{ name: '2026-12-24_1102', mimeType: FOLDER }]
        expect(backupsIn('daily', items, () => [{ name: 'manifest.json' }])).toEqual([])
    })

    it('leaves out other folders, such as the mirror itself', () => {
        const items: DriveItem[] = [{ name: 'assets-changes', mimeType: FOLDER }]
        expect(backupsIn('daily', items, () => [{ name: 'x_db.sql.gz.age' }])).toEqual([])
    })

    it('accepts only names the restore workflow accepts', () => {
        expect(isBackupStamp('2026-12-23_0317')).toBe(true)
        expect(isBackupStamp('2026-12-23')).toBe(false)
        expect(isRestoreTarget('manual', '2026-12-23_0317')).toBe(true)
        expect(isRestoreTarget('daily', 'nizmo_2026-11-23_0807_auto')).toBe(true)
        expect(isRestoreTarget('prerestore', '2026-12-23_0317')).toBe(false)
        expect(isRestoreTarget('daily', '../weekly')).toBe(false)
        expect(isRestoreTarget('daily', 'a b')).toBe(false)
        expect(isRestoreTarget('daily', undefined)).toBe(false)
    })
})
