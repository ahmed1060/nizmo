import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { PortalNotificationPreferences } from "@/components/portal/PortalNotificationPreferences"
import { authOptions } from "@/lib/auth"
import { isClientAccount } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { clientEmailPreference } from "@/lib/services/client-notifications.service"

export default async function PortalNotificationPreferencesPage() {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect("/dashboard")
    const on = await clientEmailPreference(session.user)
    if (on === null) notFound()
    return <PortalNotificationPreferences initialOn={on} />
}
