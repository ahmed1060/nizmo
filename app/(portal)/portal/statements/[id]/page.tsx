import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { isClientAccount } from "@/lib/client-session"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { portalIssuedStatement } from "@/lib/services/issued-statement.service"
import { PortalStatementCopy } from "@/components/portal/PortalStatements"

export default async function StatementCopyPage({ params, searchParams }: {
    params: Promise<{ id: string }>
    searchParams: Promise<{ print?: string }>
}) {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    if (!isClientAccount(session.user)) redirect("/dashboard")
    const { id, clientId, companyId } = session.user
    if (!clientId || !companyId) redirect(SESSION_ENDED_PATH)
    const [route, query] = await Promise.all([params, searchParams])
    const copy = await portalIssuedStatement({ id, clientId, companyId }, route.id)
    if (!copy) notFound()
    return <PortalStatementCopy {...copy} printOnOpen={query.print === "1"} />
}
