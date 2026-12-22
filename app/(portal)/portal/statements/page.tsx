import { portalPageViewer } from "@/lib/portal-page-viewer"
import { notFound } from "next/navigation"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { portalIssuedStatements } from "@/lib/services/issued-statement.service"
import { clientMessages } from "@/lib/services/client-message-template.service"
import { PortalStatements } from "@/components/portal/PortalStatements"

export default async function PortalStatementsPage() {
    const viewer = await portalPageViewer()
    const { clientId, companyId } = viewer
    const rows = await portalIssuedStatements(viewer)
    if (!rows) notFound()
    const [accountant, messages] = await Promise.all([portalAccountant(clientId), clientMessages(companyId)])
    return <PortalStatements rows={rows} client={viewer.clientName} clientAr={viewer.clientNameAr} person={viewer.person} readOnly={!!viewer.previewUntil} accountant={accountant} messages={messages} />
}
