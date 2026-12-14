import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { TaskRequestService, mayAskForTask, taskRequestRow } from "@/lib/services/task-request.service"
import AccessDenied from "@/components/AccessDenied"
import { TaskRequestScreen } from "../TaskRequestsClient"

export default async function NewTaskRequestPage() {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    const viewer = session.user
    if (accountRefusal(viewer)) return <AccessDenied />
    if (!mayAskForTask(viewer)) return <AccessDenied />
    const [clients, mine] = await Promise.all([TaskRequestService.clients(viewer, viewer.companyId!), TaskRequestService.mine(viewer)])
    return <TaskRequestScreen clients={clients} mine={mine.map(taskRequestRow)} />
}
