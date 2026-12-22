import { cache } from "react"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isClientAccount, PORTAL_SECURITY_PATH } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { readClientPortalPreview } from "@/lib/services/client-portal-preview.service"

export const readPortalSession = cache(() => getServerSession(authOptions))

export const readPortalPageViewer = cache(async () => {
    const user = (await readPortalSession())?.user
    if (!user?.id) return null
    if (!isClientAccount(user)) {
        const preview = await readClientPortalPreview(user)
        return preview ? { ...preview, person: "" } : null
    }
    if (user.clientMfaRequired && !user.mfaEnabled) return null
    if (!user.companyId || !user.clientId) return null
    return { id: user.id, companyId: user.companyId, clientId: user.clientId, clientName: user.clientName ?? "", clientNameAr: user.clientNameAr ?? null, person: user.name ?? "", previewId: null, previewUntil: null }
})

export async function portalPageViewer() {
    const viewer = await readPortalPageViewer()
    if (viewer) return viewer
    const user = (await readPortalSession())?.user
    if (isClientAccount(user) && user?.clientMfaRequired && !user.mfaEnabled) redirect(PORTAL_SECURITY_PATH)
    redirect(user?.id && !isClientAccount(user) ? "/dashboard" : SESSION_ENDED_PATH)
}
