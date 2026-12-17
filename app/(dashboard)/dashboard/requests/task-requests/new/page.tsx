import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { TaskRequestService, mayAskForTask, taskRequestRow } from "@/lib/services/task-request.service"
import AccessDenied from "@/components/AccessDenied"
import { TaskRequestScreen } from "../TaskRequestsClient"

export default async function NewTaskRequestPage({ searchParams }: { searchParams: Promise<{ record?: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    const viewer = session.user
    if (accountRefusal(viewer)) return <AccessDenied />
    if (!mayAskForTask(viewer)) return <AccessDenied />
    // Renewing a record (LATER_CHANGES_PLAN.md §7.62): the form starts from it.
    const recordId = (await searchParams).record
    const [clients, mine, renewing] = await Promise.all([
        TaskRequestService.clients(viewer, viewer.companyId!), TaskRequestService.mine(viewer),
        recordId ? TaskRequestService.renewing(viewer, recordId) : null,
    ])
    return <TaskRequestScreen clients={clients} mine={mine.map(taskRequestRow)} renewing={renewing ?? undefined} />
}
