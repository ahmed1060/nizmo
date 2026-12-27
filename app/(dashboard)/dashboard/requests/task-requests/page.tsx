import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { askedPage, pageRedirect } from "@/lib/list-page"
import { TaskRequestService, mayAskForTask, taskRequestRow } from "@/lib/services/task-request.service"
import { taskRequestFiltersOf } from "@/lib/task-request-values"
import { seenAt } from "@/lib/permissions/home"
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
    const filters = taskRequestFiltersOf(params)
    const { asked, page } = askedPage(params.page)
    const companyId = viewer.role === "SUPER_ADMIN" ? params.companyId : undefined
    const limit = 20
    // Their team's alone, opened from a number on Home that counted those
    // (LATER_CHANGES_PLAN.md §7.74), with a filter that says so. Narrowing only.
    const seen = params.view === "team" ? seenAt(viewer, "TEAM") : viewer
    const { rows, total, counts } = await TaskRequestService.list(seen, filters, page, limit, companyId)
    const pages = Math.ceil(total / limit)
    const base = "/dashboard/requests/task-requests"
    const elsewhere = pageRedirect(base, params, asked, pages)
    if (elsewhere) redirect(elsewhere)
    return <TaskRequestList filters={filters} counts={counts} rows={rows.map(taskRequestRow)} total={total} mayAsk={mayAskForTask(viewer)}
        page={page} pages={pages} superAdmin={viewer.role === "SUPER_ADMIN"} />
}
