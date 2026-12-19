import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isClientAccount } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { portalIssuedStatements } from "@/lib/services/issued-statement.service"
import { clientMessages } from "@/lib/services/client-message-template.service"
import { PortalStatements } from "@/components/portal/PortalStatements"

export default async function PortalStatementsPage() {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect("/dashboard")
    const { id, clientId, companyId, clientName, name } = session.user
    if (!clientId || !companyId) redirect(SESSION_ENDED_PATH)
    const rows = await portalIssuedStatements({ id, clientId, companyId })
    if (!rows) notFound()
    const [accountant, messages] = await Promise.all([portalAccountant(clientId), clientMessages(companyId)])
    return <PortalStatements rows={rows} client={clientName ?? ""} person={name ?? ""} accountant={accountant} messages={messages} />
}
