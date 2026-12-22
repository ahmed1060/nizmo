import { portalPageViewer } from "@/lib/portal-page-viewer"
import { notFound } from "next/navigation"
import { PortalDocuments } from "@/components/portal/PortalDocuments"
import { portalDocuments } from "@/lib/services/portal-documents.service"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { clientMessages } from "@/lib/services/client-message-template.service"

export default async function PortalDocumentsPage({ searchParams }: {
    searchParams: Promise<{ section?: string | string[] }>
}) {
    const viewer = await portalPageViewer()
    const { clientId, companyId } = viewer
    const sections = await portalDocuments(viewer)
    if (!sections) notFound()
    const [accountant, messages] = await Promise.all([portalAccountant(clientId), clientMessages(companyId)])
    const { section } = await searchParams
    const focusSection = typeof section === "string" ? section : undefined
    return <PortalDocuments sections={sections} focusSection={focusSection} client={viewer.clientName} clientAr={viewer.clientNameAr} person={viewer.person} readOnly={!!viewer.previewUntil} accountant={accountant} messages={messages} />
}
