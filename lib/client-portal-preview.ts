export const CLIENT_PREVIEW_MS = 30 * 60_000

export type ClientPortalPreview = {
    auditId: string
    clientId: string
    companyId: string
    startedAt: number
}

export type ClientPortalPreviewViewer = {
    id?: string | null
    role: string | null | undefined
    companyId?: string | null
    grants?: string | null
    preview?: unknown
    clientPortalPreview?: ClientPortalPreview | null
    emailVerified?: boolean
    mustChangePassword?: boolean
    maintenanceMode?: boolean
    userStatus?: string
    companyBanned?: boolean
    subscription?: { state?: string | null } | null
}

/** Only these pages show the read-only portal. Account pages remain client-only. */
export const isPortalPreviewPage = (path: string) => path === "/portal" || path === "/portal/statement"
    || path === "/portal/documents" || path === "/portal/statements" || path.startsWith("/portal/statements/")
