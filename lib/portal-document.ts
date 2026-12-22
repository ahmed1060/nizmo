import type { ExpiryState } from "@/lib/record-expiry"
import type { NoticeKey, NoticeParam } from "@/lib/notice"
import type { TranslationKey } from "@/lib/translations"

/**
 * Days left, as a notice's words for it (lib/plural.ts): "1 day", "3 days";
 * يوم واحد، يومان، ٣ أيام، ١١ يومًا. A notice's text is chosen once for both
 * languages, so the form is Arabic's: English's words are right for each of
 * them ("{n} days" but for one).
 */
export function daysParam(days: number): NoticeParam {
    const form = new Intl.PluralRules("ar").select(days)
    return { key: `count_days_${form}` as TranslationKey, params: { n: days } }
}

export const documentNotices = {
    shared: { type: "CLIENT_DOCUMENT_SECTION_SHARED", key: "notice_portal_section_shared" },
    record: { type: "CLIENT_DOCUMENT_RECORD_ADDED", key: "notice_portal_record_added" },
    file: { type: "CLIENT_DOCUMENT_FILE_ADDED", key: "notice_portal_file_added" },
    expiry: { type: "CLIENT_DOCUMENT_EXPIRING", key: "notice_portal_document_expiring" },
} as const satisfies Record<string, { type: string; key: NoticeKey }>

export const isDocumentNotice = (type: string) => Object.values(documentNotices).some(event => event.type === type.toUpperCase())

export const documentSectionAnchor = (id: string) => `document-section-${encodeURIComponent(id)}`

export type PortalDocumentSection = {
    id: string
    title: string
    records: {
        id: string
        content: string
        expires: string | null
        expiry: ExpiryState | null
        awaitingIssue: boolean
        files: { name: string; href: string }[]
    }[]
}
