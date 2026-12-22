import { portalPageViewer } from "@/lib/portal-page-viewer"
import { notFound } from "next/navigation"
import { portalIssuedStatement } from "@/lib/services/issued-statement.service"
import { PortalStatementCopy } from "@/components/portal/PortalStatements"

export default async function StatementCopyPage({ params, searchParams }: {
    params: Promise<{ id: string }>
    searchParams: Promise<{ print?: string }>
}) {
    const viewer = await portalPageViewer()
    const [route, query] = await Promise.all([params, searchParams])
    const copy = await portalIssuedStatement(viewer, route.id)
    if (!copy) notFound()
    return <PortalStatementCopy {...copy} printOnOpen={query.print === "1"} />
}
