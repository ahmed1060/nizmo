import { notFound, redirect } from "next/navigation"
import { PortalNotificationPreferences } from "@/components/portal/PortalNotificationPreferences"
import { readPortalSession } from "@/lib/portal-page-viewer"
import { isClientAccount, PORTAL_SECURITY_PATH } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { clientEmailPreference } from "@/lib/services/client-notifications.service"

export default async function PortalNotificationPreferencesPage() {
    const session = await readPortalSession()
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect("/dashboard")
    if (session.user.clientMfaRequired && !session.user.mfaEnabled) redirect(PORTAL_SECURITY_PATH)
    const on = await clientEmailPreference(session.user)
    if (on === null) notFound()
    return <PortalNotificationPreferences initialOn={on} />
}
