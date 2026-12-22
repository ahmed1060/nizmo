import { redirect } from "next/navigation"
import { readPortalSession } from "@/lib/portal-page-viewer"
import { isClientAccount, PORTAL_SECURITY_PATH } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { PortalPassword } from "@/components/portal/PortalPassword"

export const dynamic = 'force-dynamic'

/**
 * Change password in the client's area (CLIENT_PORTAL_PLAN.md §5.3, §12 step
 * 7d-2; PR 335), from its account menu. Whose password it is, is the
 * session's, never the address's.
 */
export default async function PortalPasswordPage() {
    const session = await readPortalSession()
    // As the area's first page (../page.tsx): an ended session to sign in,
    // and the company's people and Super Admins on to their own app.
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect('/dashboard')
    if (session.user.clientMfaRequired && !session.user.mfaEnabled) redirect(PORTAL_SECURITY_PATH)

    return <PortalPassword />
}
