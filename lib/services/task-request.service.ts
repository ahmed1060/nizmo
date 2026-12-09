import type { Prisma } from "@prisma/client"
import { sessionHasModule } from "@/lib/features/require"
import { can, grantFor, type Actor } from "@/lib/permissions/can"
import { prisma } from "@/lib/prisma"
import { teamMemberWhere } from "@/lib/team-scope"
import { taskRequestFields, type TaskRequestDecision, type TaskRequestFields } from "@/lib/task-request-values"
import { NotificationService } from "./notification.service"

const clientNames = { id: true, name: true, nameAr: true } as const
const requester = { id: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const include = { requester: { select: requester }, client: { select: clientNames } } as const
type RequestRow = Prisma.TaskRequestGetPayload<{ include: typeof include }>
type Viewer = Actor & { featureAccess?: unknown }
type Target = Pick<RequestRow, "companyId" | "requesterId" | "requester">
type TaskRequestQueue = import("@/lib/task-request-values").TaskRequestQueue

function scopeTarget(row: Target) {
    return { companyId: row.companyId, userId: row.requesterId, teamLeaderId: row.requester.teamLeaderId }
}

export function mayAskForTask(viewer: Viewer) {
    return !!viewer.id && !!viewer.companyId && sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "task_requests.create")
}

export function mayMakeRequestedTask(viewer: Viewer, row: Target) {
    return sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "tasks.create", scopeTarget(row))
}

function mayReview(viewer: Viewer, row: Target) {
    return sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "task_requests.approve", scopeTarget(row))
}

function scopeWhere(viewer: Viewer, permission: "task_requests.approve" | "tasks.create"): Prisma.TaskRequestWhereInput | null {
    if (!sessionHasModule({ user: viewer }, "TASKS")) return null
    const scope = grantFor(viewer, permission)
    if (scope === "ALL") return {}
    if (!viewer.companyId || !viewer.id) return null
    if (scope === "COMPANY") return { companyId: viewer.companyId }
    if (scope === "TEAM") return { companyId: viewer.companyId, requester: teamMemberWhere(viewer.id) }
    return null
}

function clientWhere(viewer: Viewer, companyId: string, forReview: boolean): Prisma.ClientWhereInput {
    return {
        companyId, archivedAt: null,
        ...(!forReview ? { responsibleAccountantId: viewer.id! }
            : grantFor(viewer, "task_requests.approve") === "TEAM"
                ? { responsibleAccountant: teamMemberWhere(viewer.id!) } : {}),
    }
}

function values(input: TaskRequestFields, client: { name: string; nameAr: string | null } | null) {
    const { title, description, clientId, fees, expectedCost } = input
    return { title, description, clientId: clientId ?? null, clientName: client?.name ?? null, clientNameAr: client?.nameAr ?? null, fees, expectedCost }
}

async function pickedClient(tx: Prisma.TransactionClient, clientId: string | null | undefined, where: Prisma.ClientWhereInput) {
    if (!clientId) return null
    const client = await tx.client.findFirst({ where: { ...where, id: clientId }, select: clientNames })
    if (!client) throw new Error("TASK_REQUEST_CLIENT")
    return client
}

/** The explicit lock serializes review and creation with the request’s final status. */
export async function lockTaskRequest(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "TaskRequest" WHERE id = ${id} FOR UPDATE`
    return tx.taskRequest.findUnique({ where: { id }, include })
}

export const TaskRequestService = {
    queues(viewer: Viewer) {
        return { mine: sessionHasModule({ user: viewer }, "TASKS") && !!viewer.companyId && !!viewer.id, review: !!scopeWhere(viewer, "task_requests.approve"), create: !!scopeWhere(viewer, "tasks.create") }
    },

    async list(viewer: Viewer, queue: TaskRequestQueue, page: number, limit: number, done: boolean, companyId?: string) {
        if (!sessionHasModule({ user: viewer }, "TASKS")) return { rows: [], total: 0 }
        const scope = queue === "mine"
            ? viewer.companyId && viewer.id ? { companyId: viewer.companyId, requesterId: viewer.id } : null
            : scopeWhere(viewer, queue === "review" ? "task_requests.approve" : "tasks.create")
        if (!scope) return { rows: [], total: 0 }
        const stage: Prisma.TaskRequestWhereInput = queue === "create" ? { status: "APPROVED", taskCreatedAt: null }
            : queue === "review" ? { status: done ? { not: "PENDING" } : "PENDING" } : {}
        const where = { AND: [scope, stage, viewer.role === "SUPER_ADMIN" && companyId ? { companyId } : {}] }
        const [rows, total] = await Promise.all([
            prisma.taskRequest.findMany({
                where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit,
                select: { id: true, title: true, status: true, taskCreatedAt: true, requester: { select: requester } },
            }),
            prisma.taskRequest.count({ where }),
        ])
        return { rows, total }
    },

    async read(viewer: Viewer, id: string) {
        const row = await prisma.taskRequest.findUnique({ where: { id }, include })
        if (!row) return null
        const mayDecide = mayReview(viewer, row)
        const canCreate = row.status === "APPROVED" && mayMakeRequestedTask(viewer, row)
        if (!(viewer.id === row.requesterId && viewer.companyId === row.companyId) && !mayDecide && !canCreate) return null
        return { row, mayDecide: mayDecide && row.status === "PENDING", mayCreate: canCreate && !row.taskCreatedAt }
    },

    clients(viewer: Viewer, companyId: string, forReview = false) {
        return prisma.client.findMany({ where: clientWhere(viewer, companyId, forReview), select: clientNames, orderBy: { name: "asc" } })
    },

    async submit(viewer: Viewer, input: TaskRequestFields) {
        if (!mayAskForTask(viewer)) throw new Error("ACCESS_DENIED")
        const companyId = viewer.companyId!
        return prisma.$transaction(async tx => {
            const client = await pickedClient(tx, input.clientId, clientWhere(viewer, companyId, false))
            const original = values(input, client)
            return tx.taskRequest.create({ data: { ...original, original, requesterId: viewer.id!, companyId }, select: { id: true } })
        })
    },

    async decide(viewer: Viewer, id: string, input: TaskRequestDecision) {
        return prisma.$transaction(async tx => {
            const row = await lockTaskRequest(tx, id)
            if (!row || !mayReview(viewer, row)) throw new Error("TASK_REQUEST_NOT_FOUND")
            if (row.status !== "PENDING") throw new Error("TASK_REQUEST_DECIDED")
            const client = input.clientId === row.clientId ? row.client
                : await pickedClient(tx, input.clientId, clientWhere(viewer, row.companyId, true))
            const changed = values(input, client)
            const rejectionReason = input.decision === "REJECTED" ? input.reason : null
            await tx.taskRequest.update({ where: { id }, data: {
                ...changed, status: input.decision, rejectionReason, decidedAt: new Date(), decidedById: viewer.id,
            } })
            await NotificationService.notify(row.requesterId, "TASK_REQUEST_UPDATED",
                input.decision === "APPROVED"
                    ? { key: "notice_task_request_approved", params: { title: input.title } }
                    : { key: "notice_task_request_rejected", params: { title: input.title, reason: input.reason } },
                id, tx)
            return { id }
        })
    },
}

/** Only the requested fields enter the normal task form. */
export function taskRequestPrefill(row: RequestRow) {
    const client = row.client
    return {
        id: row.id, companyId: row.companyId, client,
        ...taskRequestFields.parse({ title: row.title, description: row.description, clientId: client?.id ?? null,
            fees: Number(row.fees), expectedCost: Number(row.expectedCost) }),
    }
}
