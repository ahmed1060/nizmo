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
    || path === "/portal/tax-authority" || path === "/portal/documents" || path === "/portal/statements" || path.startsWith("/portal/statements/")

/**
 * A session keeps one preview at a time, so a tab showing an earlier one
 * would draw the next client's pages under its own client's name (PR 571).
 * Starting or ending one says so on this channel, and a tab whose preview
 * is no longer the session's leaves.
 */
const PREVIEW_CHANNEL = "client-portal-preview"

/** Tells the browser's other tabs which preview the session now has, or that it has none. */
export function announcePreview(auditId: string | null) {
    if (typeof BroadcastChannel === "undefined") return
    const channel = new BroadcastChannel(PREVIEW_CHANNEL)
    channel.postMessage({ auditId })
    channel.close()
}

/** Calls `leave` once the session's preview is no longer this tab's. Returns how to stop listening. */
export function watchPreview(auditId: string, leave: () => void): () => void {
    if (typeof BroadcastChannel === "undefined") return () => {}
    const channel = new BroadcastChannel(PREVIEW_CHANNEL)
    channel.onmessage = ({ data }) => { if (data?.auditId !== auditId) leave() }
    return () => channel.close()
}

/** Whether Exit preview, sent from a tab showing `asked`, ends the session's preview: only that one, never the one that replaced it. */
export const exitsPreview = (current: ClientPortalPreview | null | undefined, asked: unknown) =>
    !!current && (asked === undefined || current.auditId === asked)
