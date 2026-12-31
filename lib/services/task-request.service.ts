import type { Prisma } from "@prisma/client"
import { sessionHasModule } from "@/lib/features/require"
import { can, grantFor } from "@/lib/permissions/can"
import { mayReviewTaskRequest, taskRequestScope, type TaskRequestTarget, type TaskRequestViewer } from "@/lib/task-request-access"
import { prisma } from "@/lib/prisma"
import { firstNameParam } from "@/lib/notice-names"
import { teamMemberWhere } from "@/lib/team-scope"
import { holdersOf } from "@/lib/permissions/holders"
import { calendarDateStr, endOfDayIn, startOfDayIn } from "@/lib/time"
import { dayIso } from "@/lib/calendar-text"
import { WAITING_ON_ME, storedTaskReferenceAmount, taskRequestFields, taskRequestState, type TaskRequestDecision, type LinkedRecord, type TaskRequestFields, type TaskRequestFilters, type TaskRequestSubmit, type TaskRequestRow, type TaskRequestState } from "@/lib/task-request-values"
import { changesOf } from "@/lib/audit-changes"
import { AuditLogService } from "./audit-log.service"
import { NotificationService } from "./notification.service"
import { OPEN_RENEWAL, OPEN_RENEWAL_TASK, recordsToday } from "./record.service"
import { expiryDay, expiryState } from "@/lib/record-expiry"
import { clientsOf, seenClients, seesClient } from "./client-visibility"

const clientNames = { id: true, name: true, nameAr: true } as const
const requester = { id: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const include = {
    requester: { select: requester }, client: { select: clientNames },
    // The record it asks to renew (§7.62), named on the request.
    record: { select: { id: true, content: true, expiryDate: true, section: { select: { clientId: true } } } },
} as const
type RequestRow = Prisma.TaskRequestGetPayload<{ include: typeof include }>
type Viewer = TaskRequestViewer
type Target = TaskRequestTarget
const scopeTarget = taskRequestScope

export function mayAskForTask(viewer: Viewer) {
    return !!viewer.id && !!viewer.companyId && sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "task_requests.create")
}

export function mayMakeRequestedTask(viewer: Viewer, row: Target) {
    return sessionHasModule({ user: viewer }, "TASKS") && can(viewer, "tasks.create", scopeTarget(row))
}

const mayReview = mayReviewTaskRequest

/** Who an entry is by: a Super Admin, or one of the company's. */
const auditIds = (viewer: Viewer) => viewer.role === "SUPER_ADMIN" ? { superAdminId: viewer.id } : { userId: viewer.id }

function scopeWhere(viewer: Viewer, permission: "task_requests.approve" | "tasks.create"): Prisma.TaskRequestWhereInput | null {
    if (!sessionHasModule({ user: viewer }, "TASKS")) return null
    const scope = grantFor(viewer, permission)
    if (scope === "ALL") return {}
    if (!viewer.companyId || !viewer.id) return null
    if (scope === "COMPANY") return { companyId: viewer.companyId }
    if (scope === "TEAM") return { companyId: viewer.companyId, requester: teamMemberWhere(viewer.id) }
    return null
}

/**
 * The clients a request can be for (CLIENTS_PLAN.md §9.2): the ones whoever
 * asks is on; and for a reviewer who changes it, the ones they see, a team's
 * reviewer their team's of those.
 */
function clientWhere(viewer: Viewer, companyId: string, forReview: boolean): Prisma.ClientWhereInput {
    const team = teamMemberWhere(viewer.id ?? "")
    return {
        companyId, archivedAt: null,
        AND: !forReview ? [clientsOf(viewer.id ?? "")]
            : [seenClients(viewer), ...(grantFor(viewer, "task_requests.approve") === "TEAM"
                ? [{ OR: [{ responsibleAccountant: team }, { staff: { some: { user: team } } }] }] : [])],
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

/**
 * The record a renewal request is for (§7.62): one of the asker's company's
 * that they can see, with no renewal already under way or awaiting its
 * document. The record's row is locked so two can't be sent at once.
 */
async function renewedRecord(tx: Prisma.TransactionClient, viewer: Viewer, id: string) {
    await tx.$queryRaw`SELECT id FROM "ClientNote" WHERE id = ${id} FOR UPDATE`
    const record = await tx.clientRecord.findUnique({
        where: { id },
        select: {
            id: true, awaitingIssueAt: true,
            section: { select: { client: { select: { ...clientNames, companyId: true, archivedAt: true } } } },
            renewalRequests: { where: OPEN_RENEWAL, select: { id: true }, take: 1 },
            renewalTasks: { where: OPEN_RENEWAL_TASK, select: { id: true }, take: 1 },
        },
    })
    const client = record?.section.client
    if (!record || !client || client.companyId !== viewer.companyId || !can(viewer, "records.view", { companyId: client.companyId })) {
        throw new Error("RECORD_NOT_FOUND")
    }
    if (!await seesClient(viewer, { clientId: client.id, companyId: client.companyId }, tx)) throw new Error("RECORD_NOT_FOUND")
    // An archived client takes no new requests, as an ordinary one's choice doesn't offer it (Codex on PR 558).
    if (client.archivedAt) throw new Error("TASK_REQUEST_CLIENT")
    if (record.awaitingIssueAt || record.renewalRequests.length || record.renewalTasks.length) throw new Error("RECORD_RENEWAL_OPEN")
    return { id: record.id, client: { id: client.id, name: client.name, nameAr: client.nameAr } }
}

/**
 * A request's record as its screen names it (§7.62): its text, and the day it
 * expired or expires. It opens for whoever sees the records of its client.
 */
export function linkedRecord(viewer: Viewer, companyId: string, record: { id: string; content: string; expiryDate: Date | null }, seesItsClient: boolean, timeZone?: string | null): LinkedRecord {
    return {
        id: record.id, content: record.content,
        canOpen: seesItsClient && viewer.companyId === companyId && can(viewer, "records.view", { companyId }),
        day: record.expiryDate ? expiryDay(record.expiryDate) : null,
        expired: expiryState(record.expiryDate, recordsToday(timeZone)) === "expired",
    }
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

/**
 * What waits on the viewer: requests waiting for a review they may give, and
 * the approved ones ready for a task they may create. Null for whoever does
 * neither. Counted and listed by this alone, so a number and the list it opens
 * can't disagree.
 */
function waitsOnWhere(viewer: Viewer): Prisma.TaskRequestWhereInput | null {
    const review = scopeWhere(viewer, "task_requests.approve")
    const create = scopeWhere(viewer, "tasks.create")
    const parts: Prisma.TaskRequestWhereInput[] = [
        ...(review ? [{ AND: [review, STATE_WHERE.waiting] }] : []),
        ...(create ? [{ AND: [create, STATE_WHERE.ready] }] : []),
    ]
    return parts.length ? { OR: parts } : null
}

/** The filter bar's choices as conditions; a day that names none is left out. */
function filterWhere(viewer: Viewer, filters: TaskRequestFilters): Prisma.TaskRequestWhereInput[] {
    const parts: Prisma.TaskRequestWhereInput[] = []
    // Nothing waits on whoever neither reviews nor creates: none, never all.
    if (filters.state === WAITING_ON_ME) parts.push(waitsOnWhere(viewer) ?? { id: { in: [] } })
    else if (filters.state) parts.push(STATE_WHERE[filters.state])
    // The days are the company's calendar days, as each card shows its day (calendarDateStr).
    const from = filters.from ? dayIso(filters.from) : null
    const to = filters.to ? dayIso(filters.to) : null
    if (from) parts.push({ createdAt: { gte: startOfDayIn(new Date(`${from}T12:00:00Z`)) } })
    if (to) parts.push({ createdAt: { lte: endOfDayIn(new Date(`${to}T12:00:00Z`)) } })
    // Each word must be somewhere in the title, the client or the asker's
    // name, so a full name as the card shows it ("Ahmed Hassan") finds them
    // though the first and last names are stored apart.
    const words = (filters.search ?? "").split(/\s+/).filter(Boolean).slice(0, 5)
    for (const word of words) {
        const has = { contains: word, mode: "insensitive" as const }
        parts.push({ OR: [
            { title: has }, { clientName: has }, { clientNameAr: has },
            { requester: { OR: [{ firstName: has }, { lastName: has }, { firstNameAr: has }, { lastNameAr: has }] } },
        ] })
    }
    return parts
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

    /**
     * One list of every request the viewer may see, newest first, narrowed by
     * the filter bar (§7.55): where it stands, the days it was sent between,
     * and words in its title, client or the name of who asked. With the
     * counts of what waits for review and to be created, for the status filter,
     * and of what waits on the viewer: null for whoever nothing can wait on.
     */
    async list(viewer: Viewer, filters: TaskRequestFilters, page: number, limit: number, companyId?: string) {
        const scope = viewerWhere(viewer)
        if (!scope) return { rows: [], total: 0, counts: { waiting: 0, ready: 0, onMe: null } }
        const picked = viewer.role === "SUPER_ADMIN" && companyId ? { companyId } : {}
        const where = { AND: [scope, picked, ...filterWhere(viewer, filters)] }
        const waitsOn = waitsOnWhere(viewer)
        const [rows, total, waiting, ready, onMe] = await Promise.all([
            prisma.taskRequest.findMany({
                where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit, select: listed,
            }),
            prisma.taskRequest.count({ where }),
            prisma.taskRequest.count({ where: { AND: [scope, picked, STATE_WHERE.waiting] } }),
            prisma.taskRequest.count({ where: { AND: [scope, picked, STATE_WHERE.ready] } }),
            waitsOn ? prisma.taskRequest.count({ where: { AND: [scope, picked, waitsOn] } }) : null,
        ])
        return { rows, total, counts: { waiting, ready, onMe } }
    },

    /**
     * How many wait on the viewer, for Task requests' count in the side bar
     * (§7.55): those waiting for a review they may give, and the approved
     * ones ready for a task they may create. The Super Admin's is the company
     * they're looking at, or every company's.
     */
    async waitingCount(viewer: Viewer, companyId: string | null = null): Promise<number> {
        const waitsOn = waitsOnWhere(viewer)
        if (!waitsOn) return 0
        const picked = viewer.role === "SUPER_ADMIN" && companyId ? { companyId } : {}
        return prisma.taskRequest.count({ where: { AND: [picked, waitsOn] } })
    },

    /** Of those, the ones waiting for a review they may give, and when the first of them was sent (§7.73). */
    async toReview(viewer: Viewer, companyId: string): Promise<{ count: number; oldest: Date | null }> {
        const review = scopeWhere(viewer, "task_requests.approve")
        if (!review) return { count: 0, oldest: null }
        const { _count, _min } = await prisma.taskRequest.aggregate({ where: { AND: [{ companyId }, review, STATE_WHERE.waiting] }, _count: true, _min: { createdAt: true } })
        return { count: _count, oldest: _min.createdAt }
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
        const zone = row.record ? (await prisma.company.findUnique({ where: { id: row.companyId }, select: { timezone: true } }))?.timezone : null
        const record = row.record ? linkedRecord(viewer, row.companyId, row.record, await seesClient(viewer, { clientId: row.record.section.clientId, companyId: row.companyId }), zone) : null
        return { row, record, mayDecide: mayDecide && row.status === "PENDING", mayCreate: canCreate && !row.taskCreatedAt && !row.closedAt }
    },

    /**
     * The record a new request renews (§7.62), to fill the form from: one the
     * asker can see with no renewal under way. Null otherwise, and the form
     * is an ordinary one.
     */
    async renewing(viewer: Viewer, recordId: string) {
        if (!viewer.companyId || !can(viewer, "records.view", { companyId: viewer.companyId })) return null
        const record = await prisma.clientRecord.findFirst({
            where: {
                id: recordId, awaitingIssueAt: null, section: { client: { archivedAt: null, AND: [{ companyId: viewer.companyId }, seenClients(viewer)] } },
                renewalRequests: { none: OPEN_RENEWAL }, renewalTasks: { none: OPEN_RENEWAL_TASK },
            },
            select: { id: true, content: true, expiryDate: true, section: { select: { client: { select: { ...clientNames, company: { select: { timezone: true } } } } } } },
        })
        const client = record?.section.client
        if (!record || !client) return null
        const { company, ...names } = client
        return { record: linkedRecord(viewer, viewer.companyId, record, true, company.timezone), client: names }
    },

    clients(viewer: Viewer, companyId: string, forReview = false) {
        return prisma.client.findMany({ where: clientWhere(viewer, companyId, forReview), select: clientNames, orderBy: { name: "asc" } })
    },

    async submit(viewer: Viewer, input: TaskRequestSubmit) {
        if (!mayAskForTask(viewer)) throw new Error("ACCESS_DENIED")
        const companyId = viewer.companyId!
        return prisma.$transaction(async tx => {
            const asker = await tx.user.findUnique({ where: { id: viewer.id! }, select: { teamLeaderId: true, firstName: true, firstNameAr: true } })
            // A renewal (§7.62) is asked by whoever can see the record, not
            // only its client's accountant, so it takes the record's client.
            const record = input.recordId ? await renewedRecord(tx, viewer, input.recordId) : null
            const client = record ? record.client : await pickedClient(tx, input.clientId, clientWhere(viewer, companyId, false))
            const original = values({ ...input, clientId: client?.id ?? null }, client)
            // Someone who may approve their own request doesn't wait for it
            // (§7.62): it's approved as they send it, its empty amounts a
            // real 0, as an approval makes them.
            const self = { companyId, requesterId: viewer.id!, requester: { teamLeaderId: asker?.teamLeaderId ?? null } }
            const approved = mayReview(viewer, self)
            const created = await tx.taskRequest.create({
                data: {
                    ...original, original, requesterId: viewer.id!, companyId, recordId: record?.id ?? null,
                    ...(approved ? { status: "APPROVED" as const, fees: original.fees ?? 0, expectedCost: original.expectedCost ?? 0, decidedAt: new Date(), decidedById: viewer.id } : {}),
                },
                select: { id: true, status: true, fees: true, expectedCost: true },
            })
            await AuditLogService.log("CREATE_TASK_REQUEST", "TASK_REQUEST", created.id, {
                tx, companyId, ...auditIds(viewer),
                ...changesOf(null, {
                    title: original.title, description: original.description, clientId: original.clientId, clientName: original.clientName,
                    fees: created.fees, expectedCost: created.expectedCost, status: created.status, ...(record && { recordId: record.id }),
                }),
            })
            if (approved) return { id: created.id }
            // Whoever may review it is told it's waiting (§7.55): the company's
            // reviewers, and the asker's team leader where their role reviews a
            // team's. Not the asker themselves, who knows.
            const reviewers = await tx.user.findMany({
                where: {
                    companyId, id: { not: viewer.id! },
                    OR: [
                        holdersOf("task_requests.approve", "COMPANY"),
                        { id: asker?.teamLeaderId ?? "", ...holdersOf("task_requests.approve", "TEAM") },
                    ],
                },
                select: { id: true },
            })
            await NotificationService.notifyMany(reviewers.map(r => r.id), "TASK_REQUEST_NEW",
                { key: "notice_task_request_new", params: { name: firstNameParam(asker), title: original.title } }, created.id, tx)
            return { id: created.id }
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
            const decided = await tx.taskRequest.update({ where: { id }, data: {
                ...changed, status: input.decision, rejectionReason, decidedAt: new Date(), decidedById: viewer.id,
            }, select: { fees: true, expectedCost: true } })
            // What the reviewer changed in it too, as deciding it saves both.
            await AuditLogService.log(input.decision === "APPROVED" ? "APPROVE_TASK_REQUEST" : "REJECT_TASK_REQUEST", "TASK_REQUEST", id, {
                tx, companyId: row.companyId, ...auditIds(viewer),
                ...changesOf(
                    { status: row.status, title: row.title, description: row.description, clientId: row.clientId, clientName: row.clientName, fees: row.fees, expectedCost: row.expectedCost },
                    { status: input.decision, title: changed.title, description: changed.description, clientId: changed.clientId, clientName: changed.clientName, fees: decided.fees, expectedCost: decided.expectedCost },
                ),
                details: { title: changed.title, forUserId: row.requesterId, ...(rejectionReason && { rejectionReason }) },
            })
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
        await AuditLogService.log("CLOSE_TASK_REQUEST", "TASK_REQUEST", id, {
            tx, companyId: row.companyId, ...auditIds(viewer), details: { title: row.title, forUserId: row.requesterId, reason },
        })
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
