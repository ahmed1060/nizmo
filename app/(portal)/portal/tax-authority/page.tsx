import { notFound } from "next/navigation"
import { PortalTaxNotices } from "@/components/portal/PortalTaxNotices"
import { parsePaging } from "@/lib/pagination"
import { portalPageViewer } from "@/lib/portal-page-viewer"
import { portalAccountant } from "@/lib/services/client-accountant.service"
import { clientMessages } from "@/lib/services/client-message-template.service"
import { portalTaxNotices } from "@/lib/services/tax-notice.service"
import { noticeKind, PORTAL_NOTICES_PAGE } from "@/lib/tax-notices"

/** What the Tax Authority sent the client, as far as it's shown to them (TAX_SERVER_PLAN.md §5). */
export default async function PortalTaxAuthorityPage({ searchParams }: {
    searchParams: Promise<{ kind?: string | string[]; page?: string | string[] }>
}) {
    const viewer = await portalPageViewer()
    const asked = await searchParams
    const kind = noticeKind(asked.kind)
    const read = (page: number) => portalTaxNotices(viewer, kind, parsePaging(new URLSearchParams({ page: String(page), limit: String(PORTAL_NOTICES_PAGE) }), PORTAL_NOTICES_PAGE))
    let page = parsePaging(new URLSearchParams({ page: String(asked.page ?? 1) })).page
    let list = await read(page)
    // A page that's gone since, as lines were hidden: the last there is.
    if (list && list.total > 0 && !list.notices.length) {
        page = Math.ceil(list.total / PORTAL_NOTICES_PAGE)
        list = await read(page)
    }
    if (!list) notFound()
    const [accountant, messages] = await Promise.all([portalAccountant(viewer.clientId), clientMessages(viewer.companyId)])
    return <PortalTaxNotices list={list} kind={kind} page={page} client={viewer.clientName} clientAr={viewer.clientNameAr} person={viewer.person} readOnly={!!viewer.previewUntil} accountant={accountant} messages={messages} />
}
