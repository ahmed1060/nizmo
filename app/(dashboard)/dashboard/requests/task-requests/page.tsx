import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { askedPage, pageRedirect } from "@/lib/list-page"
import { TaskRequestService, mayAskForTask, taskRequestRow } from "@/lib/services/task-request.service"
import { taskRequestStateOf } from "@/lib/task-request-values"
import AccessDenied from "@/components/AccessDenied"
import { TaskRequestList } from "./TaskRequestsClient"

export default async function TaskRequestsPage({ searchParams }: {
    searchParams: Promise<Record<string, string | undefined>>
}) {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    const viewer = session.user
    if (accountRefusal(viewer)) return <AccessDenied />
    const params = await searchParams
    if (!TaskRequestService.mayOpen(viewer)) return <AccessDenied />
    const state = taskRequestStateOf(params.state) ?? TaskRequestService.firstState(viewer)
    const { asked, page } = askedPage(params.page)
    const companyId = viewer.role === "SUPER_ADMIN" ? params.companyId : undefined
    const limit = 20
    const { rows, total, counts } = await TaskRequestService.list(viewer, state, page, limit, companyId)
    const pages = Math.ceil(total / limit)
    const base = "/dashboard/requests/task-requests"
    const elsewhere = pageRedirect(base, params, asked, pages)
    if (elsewhere) redirect(elsewhere)
    return <TaskRequestList state={state} counts={counts} rows={rows.map(taskRequestRow)} mayAsk={mayAskForTask(viewer)}
        page={page} pages={pages} companyId={companyId} superAdmin={viewer.role === "SUPER_ADMIN"} />
}
