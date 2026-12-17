import type { Prisma } from "@prisma/client"
import { sessionHasModule } from "@/lib/features/require"
import { can, grantFor, type Actor } from "@/lib/permissions/can"
import { prisma } from "@/lib/prisma"
import { teamMemberWhere } from "@/lib/team-scope"
import { calendarDateStr } from "@/lib/time"
import { storedTaskReferenceAmount, taskRequestFields, taskRequestState, type TaskRequestDecision, type TaskRequestFields, type TaskRequestRow, type TaskRequestState } from "@/lib/task-request-values"
import { NotificationService } from "./notification.service"

const clientNames = { id: true, name: true, nameAr: true } as const
const requester = { id: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const include = { requester: { select: requester }, client: { select: clientNames } } as const
type RequestRow = Prisma.TaskRequestGetPayload<{ include: typeof include }>
type Viewer = Actor & { featureAccess?: unknown }
type Target = Pick<RequestRow, "companyId" | "requesterId" | "requester">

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

/**
 * What a viewer may see: their own requests, those they may review, and the
 * approved ones they may make a task for, as read() lets them open each.
 */
function viewerWhere(viewer: Viewer): Prisma.TaskRequestWhereInput | null {
    if (!sessionHasModule({ user: viewer }, "TASKS")) return null
    const review = scopeWhere(viewer, "task_requests.approve")
    // Reviewing every request already sees them all. Prisma drops an empty {}
    // inside OR rather than matching everything, so it's returned as it is.
    if (review && Object.keys(review).length === 0) return {}
    const create = scopeWhere(viewer, "tasks.create")
    const parts: Prisma.TaskRequestWhereInput[] = [
        ...(viewer.companyId && viewer.id ? [{ companyId: viewer.companyId, requesterId: viewer.id }] : []),
        ...(review ? [review] : []),
        ...(create ? [{ AND: [create, { status: "APPROVED" as const }] }] : []),
    ]
    return parts.length ? { OR: parts } : null
}

const STATE_WHERE: Record<TaskRequestState, Prisma.TaskRequestWhereInput> = {
    waiting: { status: "PENDING" },
    rejected: { status: "REJECTED" },
    ready: { status: "APPROVED", taskCreatedAt: null, closedAt: null },
    created: { status: "APPROVED", taskCreatedAt: { not: null } },
    not_created: { status: "APPROVED", closedAt: { not: null } },
}

const listed = {
    id: true, title: true, status: true, taskCreatedAt: true, closedAt: true, createdAt: true, rejectionReason: true,
    closeReason: true, clientName: true, clientNameAr: true, fees: true, expectedCost: true, requester: { select: requester },
} as const
type ListedRow = Prisma.TaskRequestGetPayload<{ select: typeof listed }>

/** A listed request as its card shows it (TaskRequestRow). */
export function taskRequestRow(row: ListedRow): TaskRequestRow {
    const state = taskRequestState(row)
    return {
        id: row.id, title: row.title, state, day: calendarDateStr(row.createdAt), requester: row.requester,
        clientName: row.clientName, clientNameAr: row.clientNameAr,
        fees: storedTaskReferenceAmount(row.fees), expectedCost: storedTaskReferenceAmount(row.expectedCost),
        reason: state === "rejected" ? row.rejectionReason : state === "not_created" ? row.closeReason : null,
    }
}

export const TaskRequestService = {
    /** Whether the list has anything the viewer may see: their own requests, or those they review or make tasks for. */
    mayOpen(viewer: Viewer) {
        return viewerWhere(viewer) !== null
    },

    /** Which list opens first: what the viewer reviews, then what they make, then their own. */
    firstState(viewer: Viewer): TaskRequestState {
        return scopeWhere(viewer, "task_requests.approve") ? "waiting" : scopeWhere(viewer, "tasks.create") ? "ready" : "waiting"
    },

    async list(viewer: Viewer, state: TaskRequestState, page: number, limit: number, companyId?: string) {
        const scope = viewerWhere(viewer)
        if (!scope) return { rows: [], total: 0, counts: { waiting: 0, ready: 0 } }
        const picked = viewer.role === "SUPER_ADMIN" && companyId ? { companyId } : {}
        const where = { AND: [scope, picked, STATE_WHERE[state]] }
        const [rows, total, waiting, ready] = await Promise.all([
            prisma.taskRequest.findMany({
                where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit, select: listed,
            }),
            prisma.taskRequest.count({ where }),
            prisma.taskRequest.count({ where: { AND: [scope, picked, STATE_WHERE.waiting] } }),
            prisma.taskRequest.count({ where: { AND: [scope, picked, STATE_WHERE.ready] } }),
        ])
        return { rows, total, counts: { waiting, ready } }
    },

    /** The viewer's own newest requests, under the form that sends a new one. */
    mine(viewer: Viewer, take = 10) {
        if (!sessionHasModule({ user: viewer }, "TASKS") || !viewer.companyId || !viewer.id) return Promise.resolve([])
        return prisma.taskRequest.findMany({
            where: { companyId: viewer.companyId, requesterId: viewer.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }], take, select: listed,
        })
    },

    async read(viewer: Viewer, id: string) {
        const row = await prisma.taskRequest.findUnique({ where: { id }, include })
        if (!row) return null
        const mayDecide = mayReview(viewer, row)
        const canCreate = row.status === "APPROVED" && mayMakeRequestedTask(viewer, row)
        if (!(viewer.id === row.requesterId && viewer.companyId === row.companyId) && !mayDecide && !canCreate) return null
        return { row, mayDecide: mayDecide && row.status === "PENDING", mayCreate: canCreate && !row.taskCreatedAt && !row.closedAt }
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
            // An amount still empty when the request is approved is a real 0
            // from here on; a waiting or rejected request keeps it empty.
            if (input.decision === "APPROVED") {
                changed.fees ??= 0
                changed.expectedCost ??= 0
            }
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

/** Closing an approved request nobody will make a task for, with a reason; the person who asked is told. */
export async function closeTaskRequest(viewer: Viewer, id: string, reason: string) {
    return prisma.$transaction(async tx => {
        const row = await lockTaskRequest(tx, id)
        if (!row || !mayMakeRequestedTask(viewer, row) || row.status !== "APPROVED") throw new Error("TASK_REQUEST_NOT_FOUND")
        if (row.taskCreatedAt) throw new Error("TASK_REQUEST_ALREADY_CREATED")
        if (row.closedAt) throw new Error("TASK_REQUEST_CLOSED")
        await tx.taskRequest.update({ where: { id }, data: { closedAt: new Date(), closedById: viewer.id, closeReason: reason } })
        await NotificationService.notify(row.requesterId, "TASK_REQUEST_UPDATED",
            { key: "notice_task_request_not_created", params: { title: row.title, reason } }, id, tx)
        return { id }
    })
}

/** Only the requested fields enter the normal task form. */
export function taskRequestPrefill(row: RequestRow) {
    const client = row.client
    return {
        id: row.id, companyId: row.companyId, client,
        ...taskRequestFields.parse({ title: row.title, description: row.description, clientId: client?.id ?? null,
            fees: storedTaskReferenceAmount(row.fees), expectedCost: storedTaskReferenceAmount(row.expectedCost) }),
    }
}
