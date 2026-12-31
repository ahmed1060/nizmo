import type { ExpiryState } from '@/lib/record-expiry'
import type { EarlierRecordFile, RecordFile } from '@/lib/record-files'
import { personName, type PersonNames } from '@/lib/names'
import type { ClientName } from '@/lib/client-list'
import type { Locale } from '@/lib/translations'
import type { RecordSectionKind } from '@/lib/record-sections'

/** A record as GET /api/records sends it (RecordService.list). */
export type RecordItem = {
    id: string
    content: string
    files: RecordFile[]
    /** Those a renewal replaced, newest first (LATER_CHANGES_PLAN.md §7.62). */
    earlierFiles: EarlierRecordFile[]
    /** Where its renewal stands, if one is under way or awaits its document. */
    renewal: 'waiting' | 'in_progress' | 'awaiting_issue' | null
    /** Its renewal request waiting for review, for one who may open it; null otherwise. */
    renewalRequestId: string | null
    /** Its client is archived, so no renewal can be asked for it. */
    clientArchived: boolean
    /** The day it expires, "YYYY-MM-DD", or null. */
    expiryDate: string | null
    /** Worked out by the server, against the same day its filter uses. */
    expiry: ExpiryState | null
    daysToExpiry?: number
    reminderDays: number | null
    createdAt: string
    lastEditedAt: string | null
    createdBy: PersonNames | null
    lastEditedBy: PersonNames | null
    /** Whoever's missing above was a Super Admin; otherwise a user since deleted. */
    createdBySuperAdmin: boolean
    lastEditedBySuperAdmin: boolean
    section: { id: string; title: string; kind: RecordSectionKind }
    /** The client it's kept for, and its company in a Super Admin's view of every company. */
    client: ClientName & { id: string; company?: string; companyAr?: string | null }
}

/** One of a client's sections, with what it holds and how many records. */
export type SectionItem = { id: string; title: string; kind: RecordSectionKind; records: number; shared?: boolean }

const lang = (locale: string) => (locale === 'ar' ? 'ar-EG' : 'en-GB')

/** "20 Oct 2026" for a calendar day, the same wherever the reader is. */
export function formatDay(day: string, locale: string): string {
    return new Date(`${day}T00:00:00Z`).toLocaleDateString(lang(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** "20 Oct 2026" for a moment, on the reader's calendar. */
export function formatMoment(iso: string, locale: string): string {
    return new Date(iso).toLocaleDateString(lang(locale), { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * Who added or edited a record: their name in the page's language (PR 416),
 * or, with none, a Super Admin (who has no user row) or a user who has since
 * been deleted.
 */
export const authorName = (
    p: PersonNames | null | undefined,
    bySuperAdmin: boolean,
    t: (key: 'role_super_admin' | 'records_deleted_user') => string,
    locale: Locale,
) => (p ? personName(p, locale) : t(bySuperAdmin ? 'role_super_admin' : 'records_deleted_user'))
