import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { askedPage, pageRedirect } from "@/lib/list-page"
import { TaskRequestService, mayAskForTask } from "@/lib/services/task-request.service"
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
    const queues = TaskRequestService.queues(viewer)
    if (!queues.mine && !queues.review && !queues.create) return <AccessDenied />
    const chosen = params.queue
    const queue = (chosen === "mine" || chosen === "review" || chosen === "create") && queues[chosen] ? chosen
        : queues.review ? "review" : queues.create ? "create" : "mine"
    const done = queue === "review" && params.done === "true"
    const { asked, page } = askedPage(params.page)
    const companyId = viewer.role === "SUPER_ADMIN" ? params.companyId : undefined
    const limit = 20
    const { rows, total } = await TaskRequestService.list(viewer, queue, page, limit, done, companyId)
    const pages = Math.ceil(total / limit)
    const base = "/dashboard/requests/task-requests"
    const elsewhere = pageRedirect(base, params, asked, pages)
    if (elsewhere) redirect(elsewhere)
    return <TaskRequestList queues={queues} queue={queue} rows={rows.map(({ taskCreatedAt, ...row }) => ({
        ...row, taskCreated: !!taskCreatedAt,
    }))} mayAsk={mayAskForTask(viewer)} page={page} pages={pages} done={done} companyId={companyId}
        superAdmin={viewer.role === "SUPER_ADMIN"} />
}
