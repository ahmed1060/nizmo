import { getServerSession } from "next-auth"
import { notFound, redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { sessionHasModule } from "@/lib/features/require"
import { verifyResourceAccess } from "@/lib/security"
import { TaskRequestService } from "@/lib/services/task-request.service"
import { storedTaskReferenceAmount, taskRequestFields, taskRequestState } from "@/lib/task-request-values"
import { calendarDateStr } from "@/lib/time"
import AccessDenied from "@/components/AccessDenied"
import { TaskRequestScreen } from "../TaskRequestsClient"

export default async function TaskRequestPage({ params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session) redirect(SESSION_ENDED_PATH)
    const viewer = session.user
    if (accountRefusal(viewer)) return <AccessDenied />
    const result = await TaskRequestService.read(viewer, (await params).id)
    if (!result) notFound()
    const { row, record, mayCreate, mayDecide } = result
    const original = taskRequestFields.safeParse(row.original)
    const originalNames = row.original as { clientName?: string; clientNameAr?: string }
    const taskId = row.createdTaskId && sessionHasModule(session, "TASKS") && await verifyResourceAccess(session, row.createdTaskId, "TASK") ? row.createdTaskId : null
    return <TaskRequestScreen clients={mayDecide ? await TaskRequestService.clients(viewer, row.companyId, true) : []} request={{
        id: row.id, state: taskRequestState(row), day: calendarDateStr(row.createdAt), title: row.title, description: row.description, clientId: row.clientId,
        clientName: row.clientName, clientNameAr: row.clientNameAr, fees: storedTaskReferenceAmount(row.fees), expectedCost: storedTaskReferenceAmount(row.expectedCost),
        requester: row.requester, record, taskId, mayCreate, mayDecide, rejectionReason: row.rejectionReason, closeReason: row.closeReason,
        original: original.success ? {
            ...original.data, clientName: originalNames.clientName ?? null, clientNameAr: originalNames.clientNameAr ?? null,
        } : null,
    }} />
}
