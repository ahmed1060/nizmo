import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { PortalDocuments } from "@/components/portal/PortalDocuments"
import { authOptions } from "@/lib/auth"
import { isClientAccount } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { portalDocuments } from "@/lib/services/portal-documents.service"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { clientMessages } from "@/lib/services/client-message-template.service"

export default async function PortalDocumentsPage({ searchParams }: {
    searchParams: Promise<{ section?: string | string[] }>
}) {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect("/dashboard")
    const { companyId, clientId, name, clientName } = session.user
    if (!companyId || !clientId) notFound()
    const sections = await portalDocuments(session.user)
    if (!sections) notFound()
    const [accountant, messages] = await Promise.all([portalAccountant(clientId), clientMessages(companyId)])
    const { section } = await searchParams
    const focusSection = typeof section === "string" ? section : undefined
    return <PortalDocuments sections={sections} focusSection={focusSection} client={clientName ?? ""} person={name ?? ""} accountant={accountant} messages={messages} />
}
