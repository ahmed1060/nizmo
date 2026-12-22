import { redirect } from "next/navigation"
import { isClientAccount } from "@/lib/client-session"
import { readPortalSession } from "@/lib/portal-page-viewer"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { PortalSecurity } from "@/components/portal/PortalSecurity"

export default async function PortalSecurityPage() {
    const user = (await readPortalSession())?.user
    if (!user?.id) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(user)) redirect("/dashboard")
    return <PortalSecurity enabled={!!user.mfaEnabled} required={!!user.clientMfaRequired} person={user.name ?? ''} client={user.clientName ?? ''} clientAr={user.clientNameAr} />
}
