import type { ExpiryState } from "@/lib/record-expiry"
import type { NoticeKey } from "@/lib/notice"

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
