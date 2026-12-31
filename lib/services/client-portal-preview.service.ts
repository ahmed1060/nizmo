import { accountRefusal } from "@/lib/account-refusal"
import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { CLIENT_ACCOUNT_ROLE, loggedAs } from "@/lib/client-session"
import { CLIENT_SESSION } from "@/lib/client-sign-in"
import { portalOpen } from "@/lib/client-invitation"
import { CLIENT_PREVIEW_MS, type ClientPortalPreview, type ClientPortalPreviewViewer } from "@/lib/client-portal-preview"
import { AuditLogService } from "./audit-log.service"
import { seenClients } from "./client-visibility"

const endId = (auditId: string) => `client-portal-preview-end:${auditId}`

function eligible(viewer: ClientPortalPreviewViewer) {
    return !!viewer.id && !!viewer.role && viewer.role !== CLIENT_ACCOUNT_ROLE && !viewer.preview &&
        viewer.emailVerified && !viewer.mustChangePassword && !accountRefusal(viewer) && can(viewer, "client_portal.preview")
}

async function previewClient(viewer: ClientPortalPreviewViewer, clientId: string) {
    if (!eligible(viewer) || (viewer.role !== "SUPER_ADMIN" && !viewer.companyId)) return null
    const client = await prisma.client.findFirst({
        // One they see: asked at every page, so one they're taken off closes.
        where: { AND: [{ id: clientId }, seenClients(viewer)] },
        select: { ...CLIENT_SESSION.client.select, companyId: true, company: CLIENT_SESSION.company },
    })
    return client && can(viewer, "client_portal.preview", client) && portalOpen(client, client.company) ? client : null
}

export async function clientPortalPreviewAvailable(viewer: ClientPortalPreviewViewer, clientId: string) {
    return !!await previewClient(viewer, clientId)
}

export async function startClientPortalPreview(viewer: ClientPortalPreviewViewer, clientId: string): Promise<ClientPortalPreview | null> {
    const client = await previewClient(viewer, clientId)
    if (!client) return null
    if (viewer.clientPortalPreview) await endClientPortalPreview(viewer, "replaced")
    const start = await AuditLogService.log("START_CLIENT_PORTAL_PREVIEW", "CLIENT", client.id, {
        ...loggedAs(viewer), details: { companyId: client.companyId },
    })
    return { auditId: start.id, clientId: client.id, companyId: client.companyId, startedAt: start.createdAt.getTime() }
}

type EndReason = "exit" | "sign-out" | "replaced" | "expired"

function endEntry(preview: ClientPortalPreview, actor: ReturnType<typeof loggedAs>, reason: EndReason, now: number) {
    const expiry = preview.startedAt + CLIENT_PREVIEW_MS
    const endedAt = new Date(Math.min(now, expiry))
    return {
        id: endId(preview.auditId), action: "END_CLIENT_PORTAL_PREVIEW", entityType: "CLIENT",
        entityId: preview.clientId, companyId: preview.companyId, ...actor,
        details: { companyId: preview.companyId, startedAt: new Date(preview.startedAt).toISOString(), endedAt: endedAt.toISOString(), reason: now >= expiry ? "expired" : reason },
    }
}

export async function endClientPortalPreview(viewer: ClientPortalPreviewViewer, reason: EndReason) {
    if (!viewer.id || !viewer.clientPortalPreview) return
    await prisma.auditLog.createMany({
        data: endEntry(viewer.clientPortalPreview, loggedAs(viewer), reason, Date.now()),
        skipDuplicates: true,
    })
}

// Preview scope is created only after the staff session and the target have been verified.
const verified = Symbol("verified portal preview")
export type PortalPreviewScope = {
    [verified]: true
    id: string
    clientId: string
    companyId: string
    clientName: string
    clientNameAr: string | null
    previewId: string
    previewUntil: number
}

export function isPortalPreviewScope(viewer: object): viewer is PortalPreviewScope {
    return verified in viewer
}

export async function readClientPortalPreview(viewer: ClientPortalPreviewViewer): Promise<PortalPreviewScope | null> {
    const preview = viewer.clientPortalPreview
    if (!viewer.id || !preview || !eligible(viewer) || Date.now() >= preview.startedAt + CLIENT_PREVIEW_MS) return null

    const [client, end] = await Promise.all([
        previewClient(viewer, preview.clientId),
        prisma.auditLog.findUnique({ where: { id: endId(preview.auditId) }, select: { id: true } }),
    ])
    if (!client || client.companyId !== preview.companyId || end || Date.now() >= preview.startedAt + CLIENT_PREVIEW_MS) return null
    return { [verified]: true, id: viewer.id, clientId: client.id, companyId: client.companyId, clientName: client.name, clientNameAr: client.nameAr, previewId: preview.auditId, previewUntil: preview.startedAt + CLIENT_PREVIEW_MS }
}

/** Record a timed-out preview even if the staff member never returns to the browser. */
export async function sweepClientPortalPreviews(now = new Date()) {
    const cutoff = new Date(now.getTime() - CLIENT_PREVIEW_MS)
    const starts = await prisma.$queryRaw<{
        id: string; entityId: string; companyId: string; userId: string | null; superAdminId: string | null; createdAt: Date
    }[]>`
        SELECT s.id, s."entityId", s.details->>'companyId' AS "companyId", s."userId", s."superAdminId", s."createdAt"
        FROM "AuditLog" s
        WHERE s.action = 'START_CLIENT_PORTAL_PREVIEW' AND s."createdAt" <= ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM "AuditLog" e WHERE e.id = 'client-portal-preview-end:' || s.id)
        ORDER BY s."createdAt"
        LIMIT 200
    `
    if (!starts.length) return
    await prisma.auditLog.createMany({
        data: starts.map(({ id, entityId, companyId, userId, superAdminId, createdAt }) =>
            endEntry({ auditId: id, clientId: entityId, companyId, startedAt: createdAt.getTime() }, { userId, superAdminId }, "expired", now.getTime())),
        skipDuplicates: true,
    })
}
