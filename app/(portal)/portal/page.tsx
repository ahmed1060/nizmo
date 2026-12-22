import { portalPageViewer } from "@/lib/portal-page-viewer"
import { redirect } from "next/navigation"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { portalTaxPosition } from "@/lib/services/tax-claim.service"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { clientMessages } from "@/lib/services/client-message-template.service"
import { PortalHome } from "@/components/portal/PortalHome"

export const dynamic = 'force-dynamic'

/**
 * The client's area's first page, its tax position (CLIENT_PORTAL_PLAN.md
 * §5.3, §6, §12 steps 7b and 8c; PRs 332 and 338). Its client is the
 * session's, never the address's, and so are its figures: read only where
 * that client is the session's company's (portalTaxPosition, PR 336).
 *
 * Then who its people can write to (step 9c, PR 344): the accountant's name
 * and number alone, as what's given to the page reaches the browser; and
 * the texts its messages are filled from, the session's company's (step 10a,
 * PR 346).
 */
export default async function PortalPage() {
    const viewer = await portalPageViewer()
    const { companyId, clientId } = viewer
    const position = await read(companyId, clientId)
    // A client deleted since the session's last check (lib/auth.ts, every
    // minute) has ended it already: it goes the way an ended session does.
    if (!position || !clientId || !companyId) redirect(viewer.previewUntil ? "/dashboard" : SESSION_ENDED_PATH)
    const [accountant, messages] = await Promise.all([portalAccountant(clientId), clientMessages(companyId)])

    return <PortalHome client={viewer.clientName} clientAr={viewer.clientNameAr} person={viewer.person} readOnly={!!viewer.previewUntil} position={position} accountant={accountant} messages={messages} />
}

async function read(companyId: string | null | undefined, clientId: string | null | undefined) {
    if (!companyId || !clientId) return null
    try {
        return await portalTaxPosition({ companyId, clientId })
    } catch (e) {
        if (e instanceof Error && e.message === "CLIENT_NOT_FOUND") return null
        throw e
    }
}
