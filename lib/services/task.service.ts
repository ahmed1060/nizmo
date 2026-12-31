import { mayAddNestedTask } from "@/lib/nested-task-access"
import { assertNestedTaskOpen } from "./nested-task.service"
import { reassignedHandIns, recordAssigneeHandIn, reopenAssigneeHandIns, requestAssigneeHandIns, requiredAssigneeIds } from "@/lib/assignee-hand-ins"
import { loggedAs } from "@/lib/client-session"
import { assertConfiguredReimbursementMethods } from "./reimbursement-methods"
import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { decidedBySaved } from "@/lib/decided-by"
import type { Prisma } from "@prisma/client"
import { noticeRow } from "@/lib/notice-row"
import { roleKindParam } from "@/lib/notice"
import { sessionParam } from "@/lib/notice-names"
import { can, canCompanyWide } from "@/lib/permissions/can"
import { scopesToTeam, teamMemberWhere, and } from "@/lib/team-scope"
import { checkAssignees } from "./assignee-guard"
import { lockTaskRequest, mayMakeRequestedTask } from "./task-request.service"
import { holdAssignees } from "./owner.service"
import { clientFor, holdClientInUse } from "./client-in-use"
import { seenClients, seesClient } from "./client-visibility"
import { CreateTaskInput, UpdateTaskInput } from "../validations/task.schema"
import { extractCoords, extractAccuracy, locationVerdict } from "@/lib/location"
import { supabase } from "@/lib/storage"
import { normalizeJsonInput } from "@/lib/json-input"
import { ATTACHMENT_NAME_MAX, attachmentsIn, checkAttachments } from "@/lib/attachment-files"
import { SystemSettingsService } from "./system-settings.service"
import { earliestDeadline } from "@/lib/deadline"
import { countingDeadline, extendDaysOf, extendedDeadline, EXTEND_REASON_MAX } from "@/lib/deadline-extension"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import { isTeamWork } from "@/lib/security"
import { isReviewed } from "@/lib/task-reviewed"
import { statusAfterApproval, holdsTypedPoints, isApproved } from "@/lib/rating"
import { lockRatingApproval, paidRatingState, tellCompletedUnrated } from "./optional-rating.service"
import { canReturnWork, hasPaidTaskCosts, mayReopen, readReopenDetails, reopenedWorkNotice, type ReopenInput } from "@/lib/work-reopen"
import { RatingService } from "./rating.service"
import { tellRatersWaiting, tellTaskReviewers } from "./work-notices"
import { shareOwed, allSharesPaid } from "@/lib/cost-shares"
import { costStillToPay, paidOnlyForParts, partHoldsCost, partPending, partSettled, partsOf, partTakesCosts, rejoinedOf, shareWaitsOnPart } from "@/lib/former-parts"
import { CashAdvanceService, spentTotal } from "@/lib/services/cash-advance.service"
import { payPartCosts } from "./task-part-payment"
import { assertStepUp } from "@/lib/step-up"
import { LocationService } from "./location.service"
import { ListService } from "./list.service"
import { onTaskOrTakenOff, snapshotOf } from "./costs-query"
import { asRecord } from "@/lib/costs-total"
import { cents, costEntry, costsWithinLimit, isCostEntry, readDescription, readReceipt } from "@/lib/task-costs"
import { checkReceipts, receiptTaken, removeReceipts } from "./cost-receipts"
import { RecordService } from "./record.service"
import { renewalChoiceSchema, type RenewalChoice } from "../validations/record.schema"
import { LOCK_WAIT } from "./attendance-lock"
import { onlyOne } from "./audit-company"
import { changesOf, type AuditChanges } from "@/lib/audit-changes"
import { countsAsAttendance, recomputeCheckInDays, syncTaskCheckIns, type CheckInDays } from "./task-check-in"

/**
 * Where a task's check measures from (CLIENTS_PLAN.md §2.5): its location's
 * pin, and that location's own radius or the system's. A task from before
 * locations has its typed location's coordinates, if it had any, and the
 * system's radius.
 */
async function checkTarget(task: { location: string | null; place: { latitude: number | null; longitude: number | null; radiusMeters: number | null } | null }) {
    const { locationVerifyRadiusMeters } = await SystemSettingsService.get()
    if (task.place && task.place.latitude !== null && task.place.longitude !== null) {
        return { coords: { lat: task.place.latitude, lng: task.place.longitude }, radius: task.place.radiusMeters ?? locationVerifyRadiusMeters }
    }
    const coords = extractCoords(task.location)
    return coords ? { coords, radius: locationVerifyRadiusMeters } : null
}

const PLACE = { select: { latitude: true, longitude: true, radiusMeters: true } } as const

/** A task's location text by its name, for its history: JSON from the form, or plain text from before it. */
/**
 * A renewal's task handed in otherwise than through its hand-in, as taking
 * its last outstanding person off it or a transfer does (§7.62; Codex on
 * PR 558): its record waits for its new document, as it does when whoever hands
 * it in doesn't add and edit records, and Complete renewal is offered on it.
 */
export async function leaveRenewalAwaiting(tx: Prisma.TransactionClient, task: { recordId: string | null; renewalSettledAt: Date | null }, now: Date) {
    if (!task.recordId || task.renewalSettledAt) return {}
    await tx.clientRecord.updateMany({ where: { id: task.recordId }, data: { awaitingIssueAt: now } })
    return { renewalSettledAt: now }
}

function nameOf(text: string | null): string | null {
    if (!text) return null
    try {
        const parsed = JSON.parse(text)
        if (parsed && typeof parsed.name === "string") return parsed.name
    } catch { /* plain text */ }
    return text
}

/**
 * TaskService
 *
 * Handles business logic for Tasks, decoupling it from the API routes.
 */
/** Each caller keeps the refusal codes its route already promises. */
const CREATE_CODES = {
    NOT_FOUND: "ASSIGNEE_NOT_FOUND",
    CROSS_COMPANY: "CROSS_COMPANY_ASSIGNMENT_FORBIDDEN",
    ADMIN_TARGET: "TL_CANNOT_ASSIGN_TO_ADMIN",
    OUTSIDE_TEAM: "TL_CANNOT_ASSIGN_OUTSIDE_TEAM",
    OWNER: "ASSIGNEE_IS_OWNER",
    // Only a transfer refuses this (assignee-guard.ts); here for the type.
    NOT_AT_WORK: "ASSIGNEE_NOT_FOUND",
} as const

/** Why a transfer's new people were refused, as its route says it (PR 371). */
const TRANSFER_CODES = {
    NOT_FOUND: "TRANSFER_ASSIGNEE_NOT_FOUND",
    CROSS_COMPANY: "CROSS_COMPANY_TRANSFER_FORBIDDEN",
    ADMIN_TARGET: "TRANSFER_TO_ADMIN_FORBIDDEN",
    OUTSIDE_TEAM: "TRANSFER_OUTSIDE_TEAM_FORBIDDEN",
    OWNER: "ASSIGNEE_IS_OWNER",
    NOT_AT_WORK: "TRANSFER_ASSIGNEE_NOT_AT_WORK",
} as const

type Db = Prisma.TransactionClient

/**
 * A task as extending it reads it, under its lock: read, checked and written
 * under the lock its comments are (LATER_CHANGES_PLAN.md §7.34, 34b-2).
 */
export async function lockedTaskForExtending(tx: Db, id: string) {
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
    return tx.task.findUnique({
        where: { id },
        select: {
            id: true, title: true, status: true, deadline: true, extendedTo: true, companyId: true, comments: true,
            company: { select: { timezone: true } },
            assignees: { select: { id: true, teamLeaderId: true } },
        },
    })
}
type ExtendableTask = NonNullable<Awaited<ReturnType<typeof lockedTaskForExtending>>>

/**
 * Extends a task whose lock the caller holds, after checking who may: Extend
 * deadline (34a-2), and an approved request for more time (34b-2). While it's
 * Pending or In progress and the date that counts has passed, by whole days
 * from today at the deadline's time on the company's clock. Its log gets the
 * new date and the reason under whoever extended it; one write that holds
 * only while nobody extended or moved it meanwhile; its people told, never
 * whoever extended it, nor those `quiet` names (told otherwise); an audit
 * line with the days, both dates and the reason. The new date.
 */
export async function extendTaskLocked(tx: Db, current: ExtendableTask, how: {
    days: number; reason: string; actorId: string; actorName: unknown; superAdmin: boolean; quiet?: string[]; requestId?: string
}): Promise<Date> {
    if (!["PENDING", "IN_PROGRESS"].includes(current.status)) throw new Error("NOT_EXTENDABLE")
    const now = new Date()
    if (countingDeadline(current).getTime() > now.getTime()) throw new Error("NOT_PAST_DEADLINE")

    const timeZone = current.company?.timezone || DEFAULT_TIME_ZONE
    const to = extendedDeadline(current, how.days, timeZone, now)
    const comments: any[] = Array.isArray(current.comments) ? [...current.comments] : []
    comments.push({
        type: "TASK_EXTENDED", author: how.actorName, authorId: how.actorId, date: now.toISOString(),
        to: to.toISOString(), ...(how.reason ? { reason: how.reason } : {}),
    })
    // Held by the lock; the guard stays, for anything that writes without taking it.
    const moved = await tx.task.updateMany({
        where: { id: current.id, extendedTo: current.extendedTo, status: current.status },
        data: { extendedTo: to, comments },
    })
    if (moved.count === 0) throw new Error("TASK_CHANGED")
    const told = current.assignees.map(a => a.id).filter(person => person !== how.actorId && !(how.quiet ?? []).includes(person))
    if (told.length > 0) {
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notifyMany(told, "TASK_EXTENDED",
            { key: "notice_task_extended" as never, params: { title: current.title, date: { date: `${calendarDateStr(to, timeZone)}T00:00:00.000Z` } } },
            current.id, tx)
    }
    const { AuditLogService } = await import("./audit-log.service")
    await AuditLogService.log("EXTEND_TASK", "TASK", current.id, {
        tx,
        userId: how.superAdmin ? null : how.actorId,
        superAdminId: how.superAdmin ? how.actorId : null,
        details: {
            days: how.days, from: countingDeadline(current).toISOString(), to: to.toISOString(),
            ...(how.reason ? { reason: how.reason } : {}),
            ...(how.requestId ? { requestId: how.requestId } : {}),
        },
    })
    return to
}

/**
 * Whether this person may extend this task's deadline: Extend tasks'
 * deadlines over it, in its company, held for a team to the team's work; the
 * Super Admin always. Extending, and transferring one past its date (task
 * transfer in place), ask it alike.
 */
export function mayExtendTask(session: any, task: { companyId: string | null; assignees: { id: string; teamLeaderId: string | null }[] }): boolean {
    if (session.user.role === "SUPER_ADMIN") return true
    if (task.companyId !== session.user.companyId) return false
    return can(session.user, "tasks.extend")
        && !(scopesToTeam(session.user, "tasks.extend") && !isTeamWork(task.assignees, session.user.id))
}

export class TaskService {
    /**
     * Creates a new task with assignment and company validation.
     */
    static async create(input: CreateTaskInput, session: any, nestedUnderTaskId?: string) {
        const userRole = session.user.role
        const userId = session.user.id
        const userCompanyId = session.user.companyId

        // A typed location is no more (CLIENTS_PLAN.md §2.3): one is picked,
        // and its text below takes the place of any the request carried.
        const { assigneeIds, deadline, clientId, locationId, titleEntryId, sourceRequestId, fees, expectedCost, ...rest } = input
        const deadlineDate = new Date(deadline)
        if (!locationId) throw new Error("TASK_LOCATION_REQUIRED")

        // 1. Cross-Company Assignment Validation
        if (userRole !== 'SUPER_ADMIN') {
            if (!userCompanyId) throw new Error("USER_NO_COMPANY")

            const verdict = await checkAssignees(assigneeIds, session, "tasks.create")
            if (!verdict.ok) throw new Error(CREATE_CODES[verdict.reason])
        }

        // 2. Deadline Safety Check (Strengthened to 3-hour minimum)
        const minDeadline = earliestDeadline()
        if (deadlineDate < minDeadline) throw new Error("DEADLINE_TOO_SOON")

        // 3. Attachment Count Limit
        if (input.attachments && Array.isArray(input.attachments) && input.attachments.length > 20) {
            throw new Error("ATTACHMENT_LIMIT_EXCEEDED")
        }

        // 3. Determine target Company ID
        let targetCompanyId = userCompanyId
        if (userRole === 'SUPER_ADMIN') {
            const firstAssignee = await prisma.user.findUnique({
                where: { id: assigneeIds[0] },
                select: { companyId: true }
            })
            targetCompanyId = firstAssignee?.companyId || null
        }
        checkAttachments(input.attachments, targetCompanyId, userRole === 'SUPER_ADMIN')

        // The client, optional, and the location, its client's or a shared
        // one, each the task's company's.
        // An archived client takes no new work (CLIENTS_PLAN.md §4.3).
        // An approved request's own client, or the task's it's added under, came
        // with the work, whether or not whoever makes this one is on it; that
        // it's theirs to make is checked below.
        const cameWith = clientId && targetCompanyId ? { clientId, companyId: targetCompanyId } : null
        const given = !!cameWith && (
            (!!sourceRequestId && !!await prisma.taskRequest.findFirst({ where: { id: sourceRequestId, ...cameWith }, select: { id: true } }))
            || (!!nestedUnderTaskId && !!await prisma.task.findFirst({ where: { id: nestedUnderTaskId, ...cameWith }, select: { id: true } })))
        const resolvedClientId = clientId ? await clientFor(clientId, targetCompanyId, given ? null : session.user) : null

        // 3. Database Transaction: for no owner, the Super Admin's too,
        // held so none is marked one meanwhile (§7.3, step 3b2, PR 428).
        return await prisma.$transaction(async (tx) => {
            if (nestedUnderTaskId) {
                // Addition and finishing use the original task row as the group lock.
                if (!can(session.user, "tasks.create")) throw new Error("ACCESS_DENIED")
                if (sourceRequestId) throw new Error("NESTED_TASK_REQUEST_CONFLICT")
                if (!targetCompanyId) throw new Error("NESTED_TASK_NOT_FOUND")
                await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${nestedUnderTaskId} AND "companyId" = ${targetCompanyId} FOR UPDATE`
                const original = await tx.task.findUnique({
                    where: { id: nestedUnderTaskId },
                    select: {
                        companyId: true, nestedUnderTaskId: true, nestedFinishedAt: true,
                        assignees: { select: { id: true, teamLeaderId: true } },
                    },
                })
                if (!original || original.companyId !== targetCompanyId || !mayAddNestedTask(session.user, original)) {
                    throw new Error("NESTED_TASK_NOT_FOUND")
                }
                if (original.nestedUnderTaskId) throw new Error("NESTED_TASK_ORIGINAL_REQUIRED")
                if (original.nestedFinishedAt) throw new Error("NESTED_TASK_GROUP_FINISHED")
                const people = [...new Set(assigneeIds)]
                if (await tx.user.count({ where: { id: { in: people }, companyId: targetCompanyId } }) !== people.length) {
                    throw new Error("CROSS_COMPANY_ASSIGNMENT_FORBIDDEN")
                }
            }
            if ((await holdAssignees(tx, assigneeIds)).size > 0) throw new Error("ASSIGNEE_IS_OWNER")
            const request = sourceRequestId ? await lockTaskRequest(tx, sourceRequestId) : null
            if (sourceRequestId) {
                if (!request || !mayMakeRequestedTask(session.user, request) || request.companyId !== targetCompanyId) {
                    throw new Error("TASK_REQUEST_NOT_FOUND")
                }
                if (request.taskCreatedAt) throw new Error("TASK_REQUEST_ALREADY_CREATED")
                if (request.status !== "APPROVED") throw new Error("TASK_REQUEST_NOT_READY")
                if (request.closedAt) throw new Error("TASK_REQUEST_CLOSED")
                // Another in its place is one they see, as in the form's list.
                if (resolvedClientId && resolvedClientId !== request.clientId
                    && (!can(session.user, "clients.view") || !await seesClient(session.user, { clientId: resolvedClientId, companyId: targetCompanyId }, tx))) {
                    throw new Error("TASK_REQUEST_CLIENT")
                }
                const people = [...new Set(assigneeIds)]
                const inCompany = await tx.user.count({ where: { id: { in: people }, companyId: request.companyId } })
                if (inCompany !== people.length) throw new Error("CROSS_COMPANY_ASSIGNMENT_FORBIDDEN")
            }
            if (resolvedClientId) await holdClientInUse(tx, resolvedClientId)
            const place = await LocationService.forTask(tx, locationId, { companyId: targetCompanyId, clientId: resolvedClientId })
            // Its title as typed, and the name it was picked as (CLIENTS_PLAN.md §5.5).
            const titleEntry = await ListService.picked(tx, titleEntryId, input.title, { companyId: targetCompanyId, kind: "TASK_TITLE" })
            const task = await tx.task.create({
                data: {
                    ...rest,
                    ...(nestedUnderTaskId && { nestedUnderTaskId }),
                    fees: fees ?? request?.fees ?? 0,
                    expectedCost: expectedCost ?? request?.expectedCost ?? 0,
                    titleEntryId: titleEntry,
                    // Its name and map link, as the releases before read them.
                    location: place.text,
                    locationId: place.id,
                    clientId: resolvedClientId,
                    // A renewal's task stays tied to its record (§7.62).
                    recordId: request?.recordId ?? null,
                    companyId: targetCompanyId,
                    assignees: { connect: assigneeIds.map(id => ({ id })) },
                    deadline: deadlineDate,
                    status: 'PENDING',
                    ...(input.attachments ? { attachments: normalizeJsonInput(input.attachments) } : {}),
                    createdBy: userRole === 'SUPER_ADMIN' ? null : userId,
                    ...(userRole === 'SUPER_ADMIN' ? {
                        comments: [{
                            text: "Task created by Super Admin",
                            author: "System",
                            date: new Date().toISOString()
                        }]
                    } : {})
                }
            })

            if (sourceRequestId) {
                await tx.taskRequest.update({
                    where: { id: sourceRequestId },
                    data: { createdTaskId: task.id, taskCreatedAt: new Date() },
                })
            }

            // Create notifications
            await tx.notification.createMany({
                data: assigneeIds.map(id => ({
                    userId: id,
                    type: 'TASK_ASSIGNED',
                    ...noticeRow({ key: 'notice_task_assigned', params: { title: input.title } }),
                    relatedId: task.id
                }))
            })

            return task
        })
    }
    /**
     * Updates task details with change tracking and coordinate verification.
     */
    /**
     * Extends a task's deadline (LATER_CHANGES_PLAN.md §7.34, 34a-2; DESIGN.md,
     * Extending a task's deadline): once the date that counts has passed,
     * while it's Pending or In progress, by whoever holds Extend tasks'
     * deadlines over it, by 1 to 30 days from today on the company's clock.
     * The deadline as set stays. Its log gets the new date and the reason, its
     * people are told, and the audit log keeps both dates.
     */
    static async extend(id: string, input: { days?: unknown; reason?: unknown }, session: any) {
        const userId: string = session.user.id
        const days = extendDaysOf(input.days)
        if (days === null) throw new Error("EXTEND_DAYS_INVALID")
        const reason = typeof input.reason === "string" ? input.reason.trim() : ""
        if (reason.length > EXTEND_REASON_MAX) throw new Error("EXTEND_REASON_TOO_LONG")

        return prisma.$transaction(async (tx) => {
            const current = await lockedTaskForExtending(tx, id)
            if (!current) throw new Error("TASK_NOT_FOUND")
            const superAdmin = session.user.role === "SUPER_ADMIN"
            if (!mayExtendTask(session, current)) throw new Error("ACCESS_DENIED")
            const to = await extendTaskLocked(tx, current, { days, reason, actorId: userId, actorName: session.user.name, superAdmin })
            return { id, extendedTo: to }
        })
    }

    static async updateDetails(id: string, input: UpdateTaskInput, session: any) {
        const { title, description, assigneeIds, deadline, difficulty, clientId, locationId, attachments, titleEntryId } = input
        const userRole = session.user.role
        const userName = session.user.name

        const existingTask = await prisma.task.findUnique({
            where: { id },
            select: {
                title: true, titleEntryId: true, description: true, location: true, attachments: true, comments: true, companyId: true,
                clientId: true, locationId: true, client: { select: { name: true } },
                // Its deadline, to tell one set anew from the same one sent back (review on PR 478).
                deadline: true,
                company: { select: { autoVerifyLocation: true } },
                // Who it already has: someone deleted among them stays (PR 371).
                assignees: { select: { id: true } },
                formerAssignees: { select: { id: true } },
            }
        })

        if (!existingTask) throw new Error("TASK_NOT_FOUND")

        // Security: Company Isolation
        if (userRole !== 'SUPER_ADMIN') {
            const userCompanyId = (session.user as any).companyId
            if (existingTask.companyId !== userCompanyId) {
                throw new Error("ACCESS_DENIED")
            }
        }

        const changes: any = {}
        if (title && existingTask.title !== title) changes.title = { from: existingTask.title, to: title }
        // The name its title is picked as (CLIENTS_PLAN.md §5.5): a new title
        // takes the one sent with it, or none if typed; the same title keeps
        // its own unless another is sent.
        const titleChanges = !!changes.title || titleEntryId !== undefined
        const newTitleEntryId = titleChanges
            ? await ListService.picked(prisma, titleEntryId, title || existingTask.title, { companyId: existingTask.companyId, kind: "TASK_TITLE", current: existingTask.titleEntryId })
            : existingTask.titleEntryId
        if (description && existingTask.description !== description) changes.description = { from: existingTask.description, to: description }

        // Its client and its location, picked again (CLIENTS_PLAN.md §2.3,
        // §3.1): each the task's company's, the location its client's or a
        // shared one, and both in its history by name. A typed location is
        // no more, so one a request carries is ignored.
        const clientChanges = clientId !== undefined && (clientId || null) !== existingTask.clientId
        const newClientId = clientChanges ? clientId || null : existingTask.clientId
        if (clientChanges) {
            const client = newClientId ? await prisma.client.findUnique({ where: { id: newClientId }, select: { companyId: true, name: true, archivedAt: true } }) : null
            if (newClientId && !client) throw new Error("CLIENT_NOT_FOUND")
            if (client && client.companyId !== existingTask.companyId) throw new Error("CROSS_COMPANY_CLIENT_FORBIDDEN")
            // Moved only to one they see; the one it has stays, whoever edits it.
            if (newClientId && !await seesClient(session.user, { clientId: newClientId, companyId: existingTask.companyId })) throw new Error("CLIENT_NOT_FOUND")
            if (client?.archivedAt) throw new Error("CLIENT_ARCHIVED")
            changes.client = { from: existingTask.client?.name ?? null, to: client?.name ?? null }
        }
        let place: Awaited<ReturnType<typeof LocationService.forTask>> | null = null
        if (clientChanges || (locationId !== undefined && locationId !== existingTask.locationId)) {
            const picked = locationId || existingTask.locationId
            if (!picked) throw new Error("TASK_LOCATION_REQUIRED")
            place = await LocationService.forTask(prisma, picked, { companyId: existingTask.companyId, clientId: newClientId })
            if (place.id !== existingTask.locationId) changes.location = { from: nameOf(existingTask.location), to: place.label }
        }

        const existingComments: any[] = Array.isArray(existingTask.comments) ? existingTask.comments : []
        let finalComments = [...existingComments, {
            text: "Task details updated",
            type: "TASK_EDITED",
            author: `${userRole} ${userName}`,
            authorId: session.user.id,
            changes: changes,
            date: new Date().toISOString()
        }]

        // Coordinate re-verification if location changed — Company Settings'
        // autoVerifyLocation gates whether this runs at all; a task with no
        // company (only possible for a SUPER_ADMIN-created task) defaults to
        // on, same as a fresh Company row would.
        const autoVerifyLocation = existingTask.company?.autoVerifyLocation ?? true
        if (place && changes.location && autoVerifyLocation) {
            const target = await checkTarget({ location: place.text, place: place.place })
            if (target) {
                const { coords: targetCoords, radius } = target
                finalComments = finalComments.map((c: any) => {
                    if (c.type === 'LOCATION_ADDED' && c.location && (!c.verificationStatus || c.autoVerified)) {
                        const submittedCoords = extractCoords(c.location)
                        if (!submittedCoords) return c

                        const accuracy = extractAccuracy(c.location)

                        // A reading taken before accuracy was recorded keeps
                        // whatever verdict it already has. It was decided under
                        // the old point-to-point rule and may already have
                        // justified a penalty; re-opening it would turn every
                        // historical verdict into review work and put nothing
                        // in the queue a person could actually resolve. One
                        // never decided has nothing to keep, and without its
                        // accuracy the rule says Needs review.
                        if (accuracy === null && c.verificationStatus) return c

                        c.verificationStatus = locationVerdict(
                            targetCoords, submittedCoords, radius, accuracy,
                        )
                        c.autoVerified = true
                    }
                    return c
                })
            }
        }

        if (attachments) checkAttachments(attachments, existingTask.companyId, userRole === 'SUPER_ADMIN', existingTask.attachments)
        const updateData: any = {
            ...(title && { title }),
            ...(titleChanges && { titleEntryId: newTitleEntryId }),
            ...(description && { description }),
            ...(difficulty !== undefined && { difficulty }),
            ...(place && { location: place.text, locationId: place.id }),
            ...(clientChanges && { clientId: newClientId }),
            ...(attachments && { attachments: normalizeJsonInput(attachments) }),
            isEdited: true,
            comments: finalComments
        }

        if (deadline) {
            const deadlineDate = new Date(deadline as string)
            // Edit details sends the deadline each time. The same one sent back is kept as it
            // is, though it has passed (an extended task's has), and keeps its extension; one
            // set anew must leave time, and is the date that counts, so an extension of the one
            // it replaces goes (§7.34, 34a-2; review on PR 478).
            if (deadlineDate.getTime() !== existingTask.deadline.getTime()) {
                if (deadlineDate < earliestDeadline()) throw new Error("DEADLINE_TOO_SOON")
                updateData.deadline = deadlineDate
                // Cleared whatever was read: one granted after the read, before this write,
                // goes too (review on PR 478).
                updateData.extendedTo = null
            }
        }

        if (assigneeIds) {
            // This was missing entirely. The task's own company was checked
            // above and then whatever ids the request carried were written, so
            // a task could be handed to another company's user, who would see
            // it in their own list. Same rule as creation, same function.
            const verdict = await checkAssignees(assigneeIds, session, "tasks.create", { kept: existingTask.assignees.map(a => a.id) })
            if (!verdict.ok) throw new Error(CREATE_CODES[verdict.reason])
            updateData.assignees = { set: assigneeIds.map((uid: string) => ({ id: uid })) }
            // Put back on, they're not former any more: each person is on one list, never both.
            const back = existingTask.formerAssignees.filter(person => assigneeIds.includes(person.id))
            if (back.length > 0) updateData.formerAssignees = { disconnect: back.map(person => ({ id: person.id })) }
        }

        // The days its check-ins changed, read again once it's saved (LATER_CHANGES_PLAN.md §7.24).
        let checkInDays: CheckInDays = []
        const saved = await prisma.$transaction(async (tx) => {
            // Nobody new on it is an owner, held so none is marked one
            // meanwhile (PR 428). New against who it has now, read under its
            // hold: someone taken off it since it was read above is new again.
            let readyForReview = false
            if (assigneeIds) {
                await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
                const current = await tx.task.findUnique({
                    where: { id },
                    select: { status: true, assigneeHandIns: true, nestedUnderTaskId: true, nestedFinishedAt: true, recordId: true, renewalSettledAt: true, assignees: { select: { id: true, status: true } } },
                })
                if (!current) throw new Error("TASK_NOT_FOUND")
                await assertNestedTaskOpen(tx, current)
                const has = current.assignees.map(person => person.id)
                if ((await holdAssignees(tx, assigneeIds.filter(uid => !has.includes(uid)))).size > 0) throw new Error("ASSIGNEE_IS_OWNER")
                const stillAssigned = new Set(requiredAssigneeIds(current.assignees))
                const required = assigneeIds.filter(uid => !has.includes(uid) || stillAssigned.has(uid))
                const handIns = reassignedHandIns(current.assigneeHandIns, has, required, current.status, new Date())
                if (handIns) {
                    Object.assign(updateData, handIns)
                    readyForReview = handIns.status === "PENDING_CONFIRMATION" && current.status !== handIns.status
                    if (readyForReview) Object.assign(updateData, await leaveRenewalAwaiting(tx, current, new Date()))
                }
            }
            if (clientChanges && newClientId) await holdClientInUse(tx, newClientId)
            // Its location is still there, held until it's saved: one deleted
            // since it was checked above isn't left on the task
            // (LATER_CHANGES_PLAN.md §7.21, PR 450).
            if (place) {
                const kept = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Location" WHERE id = ${place.id} FOR KEY SHARE`
                if (!kept.length) throw new Error("TASK_LOCATION_NOT_FOUND")
            }
            // Its charges go to its client, and move with it, but not once
            // one is collected: that one was the first client's (CLIENTS_PLAN.md
            // §6.5). Held, so none is collected meanwhile.
            if (clientChanges) {
                await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
                if (await tx.taskCost.count({ where: { taskId: id, collectedAt: { not: null } } })) throw new Error("CLIENT_HAS_COLLECTED_CHARGES")
            }
            const task = await tx.task.update({
                where: { id },
                data: updateData
            })
            // Its locations measured again from a new place count, or stop counting, as attendance (§7.24).
            checkInDays = await syncTaskCheckIns(tx, task, session.user.id)

            // Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('UPDATE_TASK_DETAILS', 'TASK', id, {
                tx,
                userId: userRole !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? session.user.id : null,
                details: { changes, deadline: updateData.deadline, difficulty: updateData.difficulty, assigneeIds }
            })

            // Whoever may review it, not only who made it (work-notices.ts).
            if (readyForReview) await tellTaskReviewers(tx, id, session.user.id, 'notice_task_all_handed_in', { title: task.title })
            if (assigneeIds) {
                await tx.notification.createMany({
                    data: assigneeIds.map((uid: string) => ({
                        userId: uid,
                        type: 'TASK_UPDATED',
                        ...noticeRow({ key: 'notice_task_updated', params: { title: title || existingTask.title, role: roleKindParam(userRole), name: sessionParam(session.user) } }),
                        relatedId: id
                    }))
                })
            }
            return task
        }, LOCK_WAIT)
        await recomputeCheckInDays(checkInDays)
        return saved
    }

    /**
     * Submits task progress or final submission.
     */
    static async submit(id: string, userId: string, session: any, data: any) {
        const { newAttachments, note, isDraft, location, locationName } = data
        const inputCosts = data.costs || data.costEntries
        // Each cost with its description, kept to the cent; one of nothing
        // isn't one. Refused before anything is read.
        const costs: { amount: number; description: string | null; nameEntryId?: unknown; receiptUrl: string | null }[] = []
        const addCost = (amount: unknown, description: unknown, nameEntryId?: unknown, receipt?: unknown) => {
            const value = cents(Number(amount))
            if (value > 0) costs.push({ amount: value, description: readDescription(description), nameEntryId, receiptUrl: readReceipt(receipt) })
        }
        if (data.cost) addCost(data.cost, data.costDescription)
        if (Array.isArray(inputCosts)) for (const c of inputCosts) addCost(c?.amount, c?.description, c?.nameEntryId, c?.receiptUrl)

        // Each receipt a photo taken here for this cost (CLIENTS_PLAN.md §6.2),
        // asked of storage before the task is held.
        const receipts = costs.flatMap(c => c.receiptUrl ? [c.receiptUrl] : [])
        if (receipts.length) {
            const owner = await prisma.task.findUnique({ where: { id }, select: { companyId: true } })
            if (!owner) throw new Error("TASK_NOT_FOUND")
            await checkReceipts(receipts, owner.companyId, session.user.role === 'SUPER_ADMIN')
        }

        // How a renewal's task is closed (LATER_CHANGES_PLAN.md §7.62): its
        // new document, checked before the task is held, or not issued yet.
        let renewal: RenewalChoice | null = null
        if (data.renewal != null && !isDraft) {
            const parsed = renewalChoiceSchema.safeParse(data.renewal)
            if (!parsed.success) throw new Error("RECORD_RENEWAL_INVALID")
            renewal = parsed.data
        }
        if (renewal?.issued) {
            const owner = await prisma.task.findUnique({ where: { id }, select: { companyId: true, recordId: true } })
            if (!owner) throw new Error("TASK_NOT_FOUND")
            if (!owner.recordId || !owner.companyId || !await RecordService.mayRenew(session, owner.companyId, owner.recordId)) throw new Error("ACCESS_DENIED")
            await RecordService.checkRenewal(session, owner.companyId, renewal)
        }

        // The days its check-in changed, read again once it's saved (LATER_CHANGES_PLAN.md §7.24).
        let checkInDays: CheckInDays = []
        const saved = await prisma.$transaction(async (tx) => {
            // Held while its comments are read and written back: two people
            // saving at once each wrote the comments as they'd read them, so
            // one's costs went from the list while their total stayed.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const currentTask = await tx.task.findUnique({
                where: { id },
                include: { assignees: true, formerAssignees: { select: { id: true } }, company: { select: { autoVerifyLocation: true } }, place: PLACE }
            })
            if (!currentTask) throw new Error("TASK_NOT_FOUND")

            // Security: Company Isolation
            const userRole = session.user.role
            if (userRole !== 'SUPER_ADMIN') {
                const userCompanyId = (session.user as any).companyId
                if (currentTask.companyId !== userCompanyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // Also check if submitting for self unless Admin
            const isAssignee = currentTask.assignees.some((a: any) => a.id === userId)
            // Someone taken off it adds costs to their part while it's open or
            // sent back to them, and nothing else: no hand-in, note, file or
            // check-in, and the task's own state stays as it is (task transfer
            // in place). Handed in or approved, their part is as it was handed in.
            const isFormer = !isAssignee && currentTask.formerAssignees.some(person => person.id === userId)
            if (isFormer) {
                if (!isDraft || costs.length === 0 || note || location || (Array.isArray(newAttachments) && newAttachments.length > 0) || data.renewal != null) throw new Error("ACCESS_DENIED")
                if (!partTakesCosts(currentTask.formerParts, userId)) throw new Error("PART_LOCKED")
            }
            // Your own task, or one you may edit — a manager submitting on
            // someone's behalf.
            if (!isAssignee && !isFormer && !can(session.user, "tasks.edit")) throw new Error("ACCESS_DENIED")
            // A decided task is not submitted again: it went back to awaiting
            // confirmation with its points still held, so approving it again
            // added them a second time, and new costs changed what a paid
            // task owes. A rejected one is redone and submitted, as before.
            if (isApproved(currentTask.status)) throw new Error("TASK_ALREADY_DECIDED")
            await assertNestedTaskOpen(tx, currentTask)

            const submitting = !isDraft
            const now = new Date()
            if (currentTask.status === "PENDING_CONFIRMATION" && !isFormer) throw new Error("WORK_HAND_IN_ALREADY_RECORDED")
            if (submitting && !isAssignee && currentTask.assignees.length) throw new Error("ACCESS_DENIED")
            const handIn = submitting ? recordAssigneeHandIn(
                currentTask.assigneeHandIns, requiredAssigneeIds(currentTask.assignees), userId, now, {
                    late: now.getTime() > currentTask.deadline.getTime(), assigneeName: session.user.name,
                },
            ) : null
            if (submitting && !handIn && isAssignee) throw new Error("WORK_HAND_IN_ALREADY_RECORDED")
            const readyForReview = submitting && (handIn?.complete ?? currentTask.assignees.length === 0)

            // Handle Attachments
            let finalAttachments: any[] = []
            if (currentTask.attachments) {
                const parsed = currentTask.attachments as any
                finalAttachments = Array.isArray(parsed) ? parsed : (parsed?.url ? [parsed] : [])
            }

            if (newAttachments && Array.isArray(newAttachments)) {
                if (finalAttachments.length + newAttachments.length > 20) {
                    throw new Error("ATTACHMENT_LIMIT_EXCEEDED")
                }
                checkAttachments(newAttachments, currentTask.companyId, userRole === 'SUPER_ADMIN')
                // Its own name, where the page sent one; who and when are the server's to say.
                const formattedNew = attachmentsIn(newAttachments).map(({ url, name }) => ({
                    url,
                    name: name?.trim().slice(0, ATTACHMENT_NAME_MAX) || url.split('/').pop() || 'Attachment',
                    uploadedBy: session.user.name || 'Unknown',
                    uploadedById: userId,
                    uploadedAt: new Date().toISOString()
                }))
                finalAttachments = [...finalAttachments, ...formattedNew]
            }

            // Handle Comments (Notes, Costs, Location)
            const comments: any[] = Array.isArray(currentTask.comments) ? currentTask.comments : []
            if (note) comments.push({ text: note, author: session.user.name, authorId: userId, date: new Date().toISOString(), type: 'SUBMISSION_NOTE' })

            const totalAdded = cents(costs.reduce((sum, c) => sum + c.amount, 0))
            if (!costsWithinLimit(totalAdded)) throw new Error("COST_LIMIT_EXCEEDED")

            // Each cost a row (CLIENTS_PLAN.md §4.5) and an entry naming it,
            // which the release before reads.
            // Each added when its entry says.
            const addedAt = new Date()
            const rows = []
            // A company that names costs from its saved list only (CLIENTS_PLAN.md §6.9).
            const listOnly = costs.length > 0 && !!(await tx.company.findUnique({ where: { id: currentTask.companyId ?? "" }, select: { costNamesFromListOnly: true } }))?.costNamesFromListOnly
            for (const c of costs) {
                // Its name as typed, and the name it was picked as (CLIENTS_PLAN.md §5.5).
                let nameEntryId = await ListService.picked(tx, c.nameEntryId, c.description, { companyId: currentTask.companyId, kind: "COST_NAME" })
                let description = c.description
                if (!nameEntryId) {
                    // Typed as one of the list's, capitals and spaces aside, it's that
                    // name, in its words, with the switch off too, as an expense's is
                    // (the owner, PR 460). Else, where the company keeps to the list,
                    // it isn't on it, and nothing is added; where not, it's kept as typed.
                    const named = description ? await ListService.named(tx, description, { companyId: currentTask.companyId, kind: "COST_NAME" }) : null
                    if (named) {
                        nameEntryId = named.id
                        description = named.name
                    } else if (listOnly) {
                        throw new Error("COST_NAME_NOT_ON_LIST")
                    }
                }
                rows.push({ id: randomUUID(), taskId: id, authorId: userId, authorName: session.user.name ?? null, amount: c.amount, description, nameEntryId, receiptUrl: c.receiptUrl, createdAt: addedAt })
            }
            for (const r of rows) {
                comments.push(costEntry({ id: r.id, amount: r.amount, description: r.description, author: r.authorName, authorId: userId, date: addedAt.toISOString() }))
            }
            // Paid from their cash advance first (CLIENTS_PLAN.md §7.2): only
            // the rest is theirs to be paid back, in their share and the total.
            // Its task's money first, then its client's, then the running balance (§7.9).
            const spentParts = await CashAdvanceService.spendFor(tx, { id: userId, role: session.user.role }, currentTask.companyId, rows.map(r => r.amount), { taskId: id, clientId: currentTask.clientId })
            const fromAdvance = spentParts.map(spentTotal)
            const owedAdded = cents(totalAdded - fromAdvance.reduce((sum, part) => sum + part, 0))

            if (location) {
                const userLocs = comments.filter((c: any) => c.type === 'LOCATION_ADDED' && c.authorId === userId)
                if (userLocs.length >= 10) throw new Error("USER_LOCATION_LIMIT")

                const locationComment: any = { text: locationName ? `Location: ${locationName}` : `Location: ${location}`, location, locationName, author: session.user.name, authorId: userId, date: new Date().toISOString(), type: 'LOCATION_ADDED' }

                // Company Settings' autoVerifyLocation gates this entirely — a
                // task with no company (only possible when SUPER_ADMIN-created)
                // defaults to on, same as a fresh Company row would.
                const autoVerifyLocation = currentTask.company?.autoVerifyLocation ?? true
                // Measured from its location's pin, within that location's own
                // radius when it has one (CLIENTS_PLAN.md §2.5).
                const target = autoVerifyLocation ? await checkTarget(currentTask) : null
                if (target) {
                    const submittedCoords = extractCoords(location)
                    if (submittedCoords) {
                        locationComment.verificationStatus = locationVerdict(
                            target.coords,
                            submittedCoords,
                            target.radius,
                            extractAccuracy(location),
                        )
                        locationComment.autoVerified = true
                    }
                }
                // Sent while the company counts task check-ins as attendance, by someone
                // whose attendance counts: stamped so, and only then a punch (§7.24, 24a).
                if (await countsAsAttendance(tx, currentTask.companyId, userId, new Date(locationComment.date))) locationComment.attendance = true
                comments.push(locationComment)
            }

            // Update data
            const updateData: any = {
                status: isFormer ? currentTask.status : readyForReview ? 'PENDING_CONFIRMATION' : 'IN_PROGRESS',
                ...(handIn && { assigneeHandIns: handIn.history }),
                attachments: finalAttachments,
                comments: comments,
                // Handed in: when, each time, for Handed in late (LATER_CHANGES_PLAN.md §7.34, 34a-3).
                ...(readyForReview && { handedInAt: now }),
            }

            if (owedAdded > 0) {
                const memberCosts: Record<string, number> = (currentTask.memberCosts as any) || {}
                const memberPaymentStatus: Record<string, string> = (currentTask.memberPaymentStatus as any) || {}

                memberCosts[userId] = cents((memberCosts[userId] || 0) + owedAdded)
                memberPaymentStatus[userId] = 'PENDING_PAYMENT'

                updateData.memberCosts = memberCosts
                updateData.memberPaymentStatus = memberPaymentStatus
                updateData.totalCost = { increment: owedAdded }
            }

            // A renewal's task settles it as it's handed in (§7.62): the new
            // document saved on the record, or the record left awaiting it,
            // as it is when whoever hands it in may not renew it (RecordService.mayRenew).
            // Only one person's task offers the choice.
            if (readyForReview && currentTask.recordId && !currentTask.renewalSettledAt) {
                if (renewal?.issued) {
                    if (requiredAssigneeIds(currentTask.assignees).length !== 1 || !await RecordService.mayRenew(session, currentTask.companyId, currentTask.recordId, tx)) throw new Error("ACCESS_DENIED")
                    await RecordService.renewIn(tx, session, currentTask.recordId, currentTask.companyId!, renewal, { taskId: id })
                } else {
                    await tx.clientRecord.updateMany({ where: { id: currentTask.recordId }, data: { awaitingIssueAt: now } })
                }
                updateData.renewalSettledAt = now
            } else if (renewal?.issued) {
                throw new Error("ACCESS_DENIED")
            }

            const task = await tx.task.update({ where: { id }, data: updateData })
            checkInDays = await syncTaskCheckIns(tx, task, userId)
            // A receipt on another cost already is that cost's (receiptUrl is
            // unique), and one on an expense is that expense's (§7.25).
            if (await receiptTaken(tx, rows.flatMap(r => r.receiptUrl ? [r.receiptUrl] : []), currentTask.companyId)) throw new Error("COST_RECEIPT_INVALID")
            if (rows.length > 0) await tx.taskCost.createMany({ data: rows.map((r, i) => ({ ...r, fromAdvance: fromAdvance[i] })) }).catch((e: any) => {
                throw e?.code === 'P2002' ? new Error("COST_RECEIPT_INVALID") : e
            })
            if (currentTask.companyId) {
                await CashAdvanceService.spent(tx, currentTask.companyId, id, rows.map((r, i) => ({ id: r.id, authorId: userId, part: fromAdvance[i], parts: spentParts[i] })), -1, { id: userId, name: session.user.name, role: session.user.role })
            }

            // Whoever may review it, not only who made it (work-notices.ts).
            if (readyForReview) await tellTaskReviewers(tx, id, userId, 'notice_task_submitted', { title: task.title, name: sessionParam(session.user) })

            return task
        }, LOCK_WAIT)
        await recomputeCheckInDays(checkInDays)
        return saved
    }

    /**
     * Reviews a task submission.
     */
    static async review(id: string, session: any, data: any) {
        const { status: statusProp, action } = data ?? {}
        const status = statusProp || action
        const userId = session.user.id
        const userRole = session.user.role
        // A decision the reviewer made, not a default: anything else used to
        // be read as a rejection, so an empty or mistyped request rejected the
        // task and took its points away.
        if (!['APPROVED', 'REJECTED', 'COMPLETED'].includes(status)) throw new Error("INVALID_REVIEW_STATUS")

        return await prisma.$transaction(async (tx) => {
            if (status !== 'REJECTED') await lockRatingApproval(tx, "TASK", id)
            const seed = await tx.task.findUnique({ where: { id }, select: { companyId: true } })
            if (!seed) throw new Error("TASK_NOT_FOUND")
            const inCompany = seed.companyId
            if (userRole !== "SUPER_ADMIN" && inCompany !== session.user.companyId) throw new Error("ACCESS_DENIED")
            const { autoReimburseNewTaskCosts, taskReimbursementMethod } = await import("./task-cost-automatic-payment")
            const automaticMethod = inCompany ? await taskReimbursementMethod(tx, inCompany) : null
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR NO KEY UPDATE`
            const oldTask = await tx.task.findUnique({
                where: { id },
                select: { status: true, difficulty: true, totalCost: true, title: true, companyId: true, nestedUnderTaskId: true, nestedFinishedAt: true, assigneeHandIns: true, company: { select: { taskRatingOptional: true } }, ratingDue: true, completedUnratedAt: true, memberCosts: true, memberPaymentStatus: true, formerParts: true, assignees: { select: { id: true, teamLeaderId: true } }, formerAssignees: { select: { id: true, teamLeaderId: true } } }
            })
            if (!oldTask) throw new Error("TASK_NOT_FOUND")
            if (status !== "REJECTED" && ["PENDING", "IN_PROGRESS"].includes(oldTask.status) && oldTask.assignees.length > 0) {
                throw new Error("WORK_HAND_INS_PENDING")
            }
            if (oldTask.companyId !== inCompany && oldTask.companyId !== null) throw new Error("PAYMENT_LIST_CHANGED")
            // Waiting for its rating, or rated, it's decided: what's left is the rating (LATER_CHANGES_PLAN.md §7.6).
            if (oldTask.status === 'AWAITING_RATING' || oldTask.completedUnratedAt || (oldTask.ratingDue && oldTask.status === 'COMPLETED')) throw new Error("TASK_ALREADY_DECIDED")
            // Rated, it stays decided when its payment is marked pending again and
            // it's back to Approved: reviewing it again would undo the rating and
            // leave its points (review on PR 457).
            if (oldTask.ratingDue && (await tx.workRating.count({ where: { taskId: id } })) > 0) throw new Error("TASK_ALREADY_DECIDED")

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                const userCompanyId = (session.user as any).companyId
                if (oldTask.companyId !== userCompanyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // Someone who reviews company-wide may not review their own work,
            // nor work they were taken off of, their costs still on it (task
            // transfer in place); a team-scoped reviewer (a Team Leader) reviews
            // their team's, their own among it.
            if (canCompanyWide(session.user, "tasks.review") && [...oldTask.assignees, ...oldTask.formerAssignees].some(a => a.id === userId)) {
                throw new Error("SELF_REVIEW_FORBIDDEN")
            }

            await assertNestedTaskOpen(tx, oldTask)

            // Approved, everyone taken off it is settled first (task transfer
            // in place): a part with their costs still to pay waits for its
            // own review, which pays them; one with nothing to pay is closed
            // with the task, by whoever approves it.
            const now = new Date()
            let formerParts: ReturnType<typeof partsOf> | null = null
            const unsettled = status !== 'REJECTED' ? oldTask.formerAssignees.filter(person => partPending(oldTask.formerParts, person.id)) : []
            if (unsettled.length > 0) {
                const theirs = await tx.taskCost.findMany({
                    where: { taskId: id, authorId: { in: unsettled.map(person => person.id) } },
                    select: { payableAt: true, amount: true, fromAdvance: true, reimbursement: { select: { id: true } } },
                })
                if (theirs.some(costStillToPay)) throw new Error("FORMER_PARTS_PENDING")
                formerParts = partsOf(oldTask.formerParts)
                for (const person of unsettled) {
                    formerParts[person.id] = { ...formerParts[person.id], status: "APPROVED", withTask: true, decidedAt: now.toISOString(), decidedById: userId, decidedByName: session.user.name ?? undefined }
                }
            }
            // Paid already: those taken off it were paid as their parts were
            // approved, and nobody else has a share left. Shares there must
            // be: a cost not split by person is paid with the task.
            const shares = asRecord(oldTask.memberCosts)
            // Read from the shares, whoever is on it now: someone paid for their
            // part may be back on it (Codex on PR 562). Before its review, no
            // other share is ever paid.
            const paidAlready = Number(oldTask.totalCost) > 0 && Object.keys(shares).length > 0
                && allSharesPaid(shares, asRecord(oldTask.memberPaymentStatus), oldTask.totalCost)

            // Approved, it's rated work (LATER_CHANGES_PLAN.md §7.6): with nothing to
            // pay it waits for its rating, otherwise it's paid first. Its points
            // come from the ratings, so approving gives none; one approved before
            // ratings came in gives back the points it was given, as rejecting it does.
            const approving = status !== 'REJECTED'
            const ratingOptional = approving && !!oldTask.company?.taskRatingOptional
            const newStatus = approving ? statusAfterApproval(Number(oldTask.totalCost) === 0 || paidAlready, ratingOptional) : 'REJECTED'
            const completedUnratedAt = newStatus === 'COMPLETED' ? new Date() : null
            const pointDelta = holdsTypedPoints(oldTask.status, oldTask.ratingDue) ? -oldTask.difficulty : 0

            const task = await tx.task.update({
                where: { id },
                data: {
                    status: newStatus, ratingDue: approving, ratingOptional, completedUnratedAt,
                    ...(approving && paidAlready && { paymentStatus: 'PAID' as const }),
                    ...(formerParts && { formerParts: formerParts as any }),
                    ...(!approving && { assigneeHandIns: requestAssigneeHandIns(oldTask.assigneeHandIns, oldTask.assignees.map(person => person.id)) }),
                    lastStatusUpdateBy: decidedBySaved(session.user),
                },
                // select, not `assignees: true` — the latter pulls every User
                // column, password hash and mfaSecret included, straight into
                // this function's return value, which the API route sends to
                // the client as-is. Only `.length` (line below) and `.id`
                // (the point-delta update above) are ever read from this.
                include: { assignees: { select: { id: true } } }
            })

            if (completedUnratedAt) await tellCompletedUnrated(tx, "TASK", [task])
            // Told how it was decided, as an obligation's people are; "completed,
            // yet to be rated" already says it was approved. Not the reviewer.
            else {
                const told = oldTask.assignees.map(a => a.id).filter(person => person !== userId)
                const decided = noticeRow({ key: approving ? 'notice_task_approved' : 'notice_task_rejected', params: { title: task.title } })
                if (told.length > 0) await tx.notification.createMany({ data: told.map(person => ({ userId: person, type: 'TASK_REVIEWED', ...decided, relatedId: id })) })
            }
            // Waiting for its rating: whoever may rate it is told (work-notices.ts).
            if (newStatus === 'AWAITING_RATING') {
                // Those moved off it are rated with the rest, so whoever is told may rate them too.
                await tellRatersWaiting(tx, "TASK", { id, title: task.title, companyId: oldTask.companyId, assignees: [...oldTask.assignees, ...oldTask.formerAssignees] }, userId)
            }

            if (pointDelta !== 0) {
                await tx.user.updateMany({
                    where: { id: { in: oldTask.assignees.map(a => a.id) } },
                    data: { totalDifficultyPoints: { increment: pointDelta } }
                })
            }

            // Approved, what anyone still holds for it in cash advances joins
            // their running balance (CLIENTS_PLAN.md §7.9). Rejected, it
            // stays: the task can be handed in again.
            if (automaticMethod === "CUSTODY" && !isReviewed(oldTask.status)) {
                const holders = await tx.cashAdvanceEntry.findMany({
                    where: { forTaskId: id }, select: { userId: true }, distinct: ["userId"],
                })
                // Those taken off it too (task transfer in place): their costs are
                // paid here, so their advance is held in the same sorted order.
                const people = [...new Set([...oldTask.assignees.map(person => person.id), ...oldTask.formerAssignees.map(person => person.id), ...holders.map(holder => holder.userId)])].sort()
                for (const personId of people) await CashAdvanceService.lockPerson(tx, personId)
            }
            if (approving && oldTask.companyId) {
                await CashAdvanceService.movePart(tx, oldTask.companyId, { taskId: id, clientId: null }, "TASK_APPROVED", { id: userId, name: session.user.name, role: userRole })
            }

            // 5. Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('REVIEW_TASK', 'TASK', id, {
                tx,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                details: {
                    taskTitle: task.title,
                    oldStatus: oldTask.status,
                    newStatus,
                    pointsChange: pointDelta,
                    assigneeCount: task.assignees.length
                }
            })

            // Lateness is read from when it was handed in, on its page and its
            // rating card ("Handed in late", LATER_CHANGES_PLAN.md §7.34, 34a-3),
            // not flagged in its log on approving.

            if (!isReviewed(oldTask.status) && Number(oldTask.totalCost) > 0) {
                await autoReimburseNewTaskCosts(tx, id, automaticMethod, { id: userId, name: session.user.name, role: userRole })
                return tx.task.findUniqueOrThrow({ where: { id }, include: { assignees: { select: { id: true } } } })
            }
            return task
        }, { timeout: 120_000 })
    }

    /**
     * Applies a manual penalty.
     */
    static async applyPenalty(id: string, targetUserId: string, amount: number, session: any) {
        const now = new Date()

        return await prisma.$transaction(async (tx) => {
            const task = await tx.task.findUnique({ where: { id }, include: { assignees: { select: { id: true, teamLeaderId: true } } } })
            if (!task) throw new Error("TASK_NOT_FOUND")
            // A task's penalty falls on one of its own people. The id came
            // from the request and was never checked against the task: anyone
            // allowed to penalise one task could take pay from any account,
            // in any company, by naming it.
            const target = task.assignees.find(a => a.id === targetUserId)
            if (!target) throw new Error("NOT_AN_ASSIGNEE")
            // And within the scope the caller penalises at: held for a team,
            // a task shared with someone outside it is theirs to open, but
            // that person's pay is not theirs to cut.
            if (!can(session.user, "tasks.penalize", { companyId: task.companyId, userId: target.id, teamLeaderId: target.teamLeaderId })) {
                throw new Error("OUTSIDE_TEAM")
            }

            // Through SalaryService, not a second hand-rolled find-or-create.
            // This block used to compute its own days-in-month and read its own
            // base salary, so there were two definitions of how a SalaryRecord
            // is born and they could disagree about the same month. It also
            // wrote an adjustment row with no period and no provenance, which
            // is what made a penalty impossible to trace back to its task.
            const { SalaryService } = await import("./salary.service")
            const { month: currentMonth, year: currentYear } = await SalaryService.applyAdjustment({
                userId: targetUserId,
                type: 'DEDUCTION',
                amount,
                source: 'TASK_PENALTY',
                sourceId: id,
                reason: "Lateness Penalty Deduction",
            }, tx)

            const comments: any[] = Array.isArray(task.comments) ? task.comments : []
            comments.push({
                text: `Lateness Penalty Deduction applied with ${amount} days`,
                author: "System",
                date: now.toISOString(),
                type: 'SYSTEM_DEDUCTION',
                amount: amount
            })

            await tx.task.update({
                where: { id },
                data: { comments }
            })

            // Told, as a deduction added by hand is; the notice opens the task, where its log shows it.
            await tx.notification.create({
                data: { userId: targetUserId, type: 'TASK_PENALTY', ...noticeRow({ key: 'notice_task_penalty', params: { amount, title: task.title } }), relatedId: id },
            })

            // Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('APPLY_TASK_PENALTY', 'TASK', id, {
                tx,
                userId: session.user.role !== 'SUPER_ADMIN' ? session.user.id : null,
                superAdminId: session.user.role === 'SUPER_ADMIN' ? session.user.id : null,
                details: { targetUserId, amount, month: currentMonth, year: currentYear, reason: "Lateness Penalty Deduction" }
            })

            return { id }
        }, LOCK_WAIT)
    }

    /**
     * Transfers a task.
     */
    /**
     * Transfers a task in place (task transfer in place, the owner's
     * decision): the task itself moves to the people picked, with its
     * history, files and costs; nothing is copied and nothing deleted.
     *
     * Only while it's Pending or In progress, to at least one person, at
     * work, and only when it changes who has it. Whoever's taken off it is
     * kept as a former assignee: their costs and check-ins stay on it under
     * their names, and they're paid for them.
     * Past the date that counts, it's extended as it's transferred, by
     * whoever may extend it. An optional reason goes in its log.
     */
    static async transfer(id: string, session: any, data: any) {
        const userId: string = session.user.id
        const userRole = session.user.role
        const superAdmin = userRole === "SUPER_ADMIN"
        const raw: unknown = data?.newAssigneeIds
        if (!Array.isArray(raw) || raw.some(person => typeof person !== "string" || !person)) throw new Error("TRANSFER_EMPTY")
        // Each person once: a duplicate is the same person.
        const newAssigneeIds = [...new Set(raw as string[])]
        // Never left with nobody (the 4 bugs found reviewing transfer: one
        // sent with nobody closed the task).
        if (newAssigneeIds.length === 0) throw new Error("TRANSFER_EMPTY")
        // Who takes what someone taken off holds for the task (§7.9, 7h):
        // someone it goes to, picked, or its only person.
        const heldGoesTo: unknown = data?.heldGoesTo
        if (heldGoesTo !== undefined && heldGoesTo !== null && (typeof heldGoesTo !== "string" || !newAssigneeIds.includes(heldGoesTo))) {
            throw new Error("TRANSFER_HELD_RECEIVER_INVALID")
        }
        const picked = typeof heldGoesTo === "string" ? heldGoesTo : null
        const reason = typeof data?.reason === "string" ? data.reason.trim() : ""
        if (reason.length > EXTEND_REASON_MAX) throw new Error("TRANSFER_REASON_TOO_LONG")
        // Days to extend it by, said only where its date has passed.
        const extendRaw: unknown = data?.extendDays
        const asked = !(extendRaw === undefined || extendRaw === null || extendRaw === "")
        const extendDays = asked ? extendDaysOf(extendRaw) : null
        if (asked && extendDays === null) throw new Error("EXTEND_DAYS_INVALID")

        return await prisma.$transaction(async (tx) => {
            const membership = await tx.task.findUnique({ where: { id }, select: { nestedUnderTaskId: true } })
            if (membership?.nestedUnderTaskId) {
                await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${membership.nestedUnderTaskId} FOR UPDATE`
            }
            // Held first, so who it has is read as it is, not as another change left it a moment ago (PR 428).
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const task = await tx.task.findUnique({
                where: { id },
                select: {
                    id: true, title: true, status: true, deadline: true, extendedTo: true, companyId: true, comments: true,
                    assigneeHandIns: true, nestedUnderTaskId: true, nestedFinishedAt: true, recordId: true, renewalSettledAt: true,
                    company: { select: { timezone: true } },
                    assignees: { select: { id: true, status: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
                    formerAssignees: { select: { id: true } },
                    formerParts: true,
                },
            })
            if (!task) throw new Error("TASK_NOT_FOUND")

            const currentAssigneeIds = task.assignees.map(a => a.id)
            const isAssignee = currentAssigneeIds.includes(userId)
            if (!isAssignee && !can(session.user, "tasks.transfer")) throw new Error("UNAUTHORIZED_TRANSFER")
            // Only work still being done moves: one handed in, decided or
            // done is not (the 4 bugs: the server took it, whatever the page offered).
            if (!["PENDING", "IN_PROGRESS"].includes(task.status)) throw new Error("TASK_NOT_TRANSFERABLE")

            const keptIds = newAssigneeIds.filter(person => currentAssigneeIds.includes(person))
            const addedIds = newAssigneeIds.filter(person => !currentAssigneeIds.includes(person))
            const removedIds = currentAssigneeIds.filter(person => !newAssigneeIds.includes(person))
            if (addedIds.length === 0 && removedIds.length === 0) throw new Error("TRANSFER_NO_CHANGE")

            // Who it's added to, by the rule creating and reassigning have:
            // held for a team, the team, no Admins; never another company's,
            // a deleted account, or an owner (PR 371, PR 428); and, for a
            // transfer, only someone at work (the 4 bugs).
            if ((await holdAssignees(tx, addedIds)).size > 0) throw new Error("ASSIGNEE_IS_OWNER")
            const verdict = await checkAssignees(addedIds, session, "tasks.transfer", { client: tx as any })
            if (!verdict.ok) throw new Error(TRANSFER_CODES[verdict.reason])

            await assertNestedTaskOpen(tx, task)

            // Past the date that counts, the new people get days to do it:
            // it's extended as it's transferred, by whoever may extend it
            // (the owner's decision). Within it, it stays as it is.
            const now = new Date()
            let comments: any[] = Array.isArray(task.comments) ? [...task.comments] : []
            if (countingDeadline(task).getTime() <= now.getTime()) {
                if (extendDays === null) throw new Error("TRANSFER_EXTENSION_REQUIRED")
                if (!mayExtendTask(session, task)) throw new Error("TRANSFER_EXTENSION_FORBIDDEN")
                // Its people hear of it as the transfer: none told twice.
                await extendTaskLocked(tx, task, { days: extendDays, reason, actorId: userId, actorName: session.user.name, superAdmin, quiet: [...currentAssigneeIds, ...addedIds] })
                const extended = await tx.task.findUnique({ where: { id }, select: { comments: true } })
                comments = Array.isArray(extended?.comments) ? [...(extended.comments as any[])] : comments
            }

            // Names as they are now, kept in its log.
            const added = addedIds.length
                ? await tx.user.findMany({ where: { id: { in: addedIds } }, select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } })
                : []
            const named = (person: { id: string; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }) =>
                ({ id: person.id, firstName: person.firstName, lastName: person.lastName, firstNameAr: person.firstNameAr, lastNameAr: person.lastNameAr })
            comments.push({
                type: "TASK_TRANSFERRED",
                author: session.user.name,
                authorId: userId,
                date: now.toISOString(),
                from: task.assignees.filter(a => removedIds.includes(a.id)).map(named),
                to: addedIds.map(person => added.find(u => u.id === person)).filter(Boolean).map(person => named(person!)),
                ...(reason ? { reason } : {}),
            })

            // Its hand-ins as reassigning leaves them: the new people owe
            // theirs; handed in by everyone left, it's ready for review.
            const stillAssigned = new Set(requiredAssigneeIds(task.assignees))
            const required = newAssigneeIds.filter(person => !currentAssigneeIds.includes(person) || stillAssigned.has(person))
            const handIns = reassignedHandIns(task.assigneeHandIns, currentAssigneeIds, required, task.status, now)
            const readyForReview = !!handIns && handIns.status === "PENDING_CONFIRMATION" && task.status !== handIns.status
            const settled = readyForReview ? await leaveRenewalAwaiting(tx, task, now) : {}
            const formerIds = task.formerAssignees.map(person => person.id)
            // Each person taken off hands in their part (lib/former-parts.ts),
            // opened now, and is paid for it once it's approved. Someone put
            // back on has none open; one whose part was approved keeps it,
            // marked with when they came back: what they spent before stays
            // paid, or payable, for that part, and only what they spend from
            // then on is the work's (Codex on PR 562).
            const parts = partsOf(task.formerParts)
            for (const person of removedIds) parts[person] = { status: "OPEN", openedAt: now.toISOString() }
            for (const person of addedIds) {
                if (parts[person]?.status === "APPROVED" && formerIds.includes(person)) parts[person] = { ...parts[person], rejoinedAt: now.toISOString() }
                else delete parts[person]
            }

            await (tx.task as any).update({
                where: { id },
                data: {
                    assignees: { set: newAssigneeIds.map(person => ({ id: person })) },
                    // Taken off, they stay on its record; put back on, they're not former.
                    formerAssignees: {
                        connect: removedIds.filter(person => !formerIds.includes(person)).map(person => ({ id: person })),
                        disconnect: addedIds.filter(person => formerIds.includes(person)).map(person => ({ id: person })),
                    },
                    formerParts: parts,
                    comments,
                    lastStatusUpdateBy: decidedBySaved(session.user),
                    ...(handIns ?? {}),
                    ...settled,
                },
            })

            // What anyone taken off holds for it passes to someone on it, or
            // joins their running balance (§7.9, 7h): the task stays the same.
            if (removedIds.length > 0) {
                const companyId = task.companyId as string
                await CashAdvanceService.followTransfer(tx, {
                    companyId, taskId: id,
                    current: currentAssigneeIds, next: newAssigneeIds, picked,
                    mayPass: person => can(session.user, "cash_advances.give", { companyId, userId: person.id, teamLeaderId: person.teamLeaderId }),
                    assertCode: () => assertStepUp(session, "cash_advances.give"),
                    by: { id: userId, name: session.user.name, role: userRole },
                })
            }

            if (addedIds.length > 0) {
                await tx.notification.createMany({
                    data: addedIds.map(person => ({
                        userId: person,
                        type: 'TASK_ASSIGNED',
                        ...noticeRow({ key: 'notice_task_transferred', params: { title: task.title } }),
                        relatedId: id,
                    })),
                })
            }
            // Taken off it, they're asked to hand in their part, on the task's own page.
            if (removedIds.length > 0) {
                await tx.notification.createMany({
                    data: removedIds.map(person => ({
                        userId: person,
                        type: 'TASK_TRANSFERRED_AWAY',
                        ...noticeRow({ key: 'notice_task_transferred_away', params: { title: task.title } }),
                        relatedId: id,
                    })),
                })
            }
            // Whoever may review it, not only who made it (work-notices.ts).
            if (readyForReview) await tellTaskReviewers(tx, id, userId, 'notice_task_all_handed_in', { title: task.title })

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('TRANSFER_TASK', 'TASK', id, {
                tx,
                userId: superAdmin ? null : userId,
                superAdminId: superAdmin ? userId : null,
                details: {
                    addedCount: addedIds.length,
                    removedCount: removedIds.length,
                    keptCount: keptIds.length,
                    newAssigneeIds,
                    removedIds,
                    ...(reason ? { reason } : {}),
                    ...(extendDays !== null ? { days: extendDays } : {}),
                },
            })

            return { taskId: id }
        }, LOCK_WAIT)
    }

    /**
     * What Transfer task's dialog says before it's sent (task transfer in
     * place), for whoever may transfer it, as `transfer` checks: what
     * happens to what's held for the task (CLIENTS_PLAN.md §7.9, 7h) for the
     * people it would go to, and who'd take what those taken off hold, if
     * picked; and whether its date has passed, so it's extended as it's
     * transferred, and whether this person may extend it.
     */
    static async transferPreview(id: string, session: any, next: string[], picked: string | null) {
        const task = await prisma.task.findUnique({
            where: { id },
            select: { companyId: true, deadline: true, extendedTo: true, assignees: { select: { id: true, teamLeaderId: true } } },
        })
        if (!task?.companyId) throw new Error("TASK_NOT_FOUND")
        const current = task.assignees.map(a => a.id)
        if (!current.includes(session.user.id) && !can(session.user, "tasks.transfer")) throw new Error("UNAUTHORIZED_TRANSFER")
        const held = await CashAdvanceService.transferPreview(session.user, { companyId: task.companyId, taskId: id, current, next, picked })
        const overdue = countingDeadline(task).getTime() <= Date.now()
        return {
            ...held,
            // The date that counts, passed: the transfer extends it, by days from today.
            overdue: overdue ? { deadline: countingDeadline(task).toISOString(), mayExtend: mayExtendTask(session, task) } : null,
        }
    }

    /**
     * Acknowledges a task edit.
     */
    /**
     * Clears the "this task was edited" notice. It is the assignee telling us
     * they have seen the change, so only an assignee may clear it — anyone
     * else doing so hides the change from the person it was for. The Super
     * Admin may, as everywhere.
     */
    static async acknowledge(id: string, session: any) {
        const task = await prisma.task.findUnique({
            where: { id },
            select: { assignees: { select: { id: true } } },
        })
        if (!task) throw new Error("TASK_NOT_FOUND")
        const isAssignee = task.assignees.some(a => a.id === session.user.id)
        if (!isAssignee && session.user.role !== 'SUPER_ADMIN') throw new Error("ACCESS_DENIED")

        return await prisma.task.update({
            where: { id },
            data: { isEdited: false }
        })
    }

    /**
     * Deletes a task.
     */
    static async delete(id: string, session: any) {
        const userId = session.user.id
        const userRole = session.user.role
        // Its costs' receipts, removed from storage once it's gone (CLIENTS_PLAN.md §6.2).
        let receipts: { urls: (string | null)[]; companyId: string | null } = { urls: [], companyId: null }

        let checkInDays: CheckInDays = []
        const deleted = await prisma.$transaction(async (tx) => {
            // Held until it's gone, as paying holds it: a payment recorded
            // meanwhile is read below, rather than deleted with the task.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const task = await tx.task.findUnique({
                where: { id },
                select: { status: true, difficulty: true, ratingDue: true, nestedUnderTaskId: true, nestedFinishedAt: true,
                    nestedTasks: { take: 1, select: { id: true } },
                    assignees: { select: { id: true } }, formerAssignees: { select: { id: true } }, attachments: true, companyId: true, clientId: true, title: true, paymentStatus: true, memberPaymentStatus: true,
                    description: true, deadline: true, extendedTo: true, location: true, fees: true, expectedCost: true, createdBy: true }
            })
            if (!task) throw new Error("TASK_NOT_FOUND")

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                const userCompanyId = (session.user as any).companyId
                if (task.companyId !== userCompanyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // Taken off it in a transfer, their work is still on it (task transfer in place).
            const isSelfAssigned = [...task.assignees, ...task.formerAssignees].some((a: any) => a.id === userId)
            if (canCompanyWide(session.user, "tasks.delete") && isSelfAssigned) {
                throw new Error("SELF_DELETION_FORBIDDEN")
            }

            await assertNestedTaskOpen(tx, task)
            if (task.nestedTasks?.length) {
                throw new Error("NESTED_TASK_ORIGINAL_HAS_MEMBERS")
            }

            // Its costs paid, it stays, and its payment record with it
            // (CLIENTS_PLAN.md §4.2): paid in full, or anyone's part of it,
            // their payments read as the task's page reads them.
            const paidParts = Object.values(asRecord(task.memberPaymentStatus))
            if (task.paymentStatus === 'PAID' || paidParts.includes('PAID') ||
                await tx.expense.findFirst({ where: { taskCost: { taskId: id } }, select: { id: true } })) {
                throw new Error("TASK_HAS_PAID_COSTS")
            }
            // Its costs charged to its client, it stays, as what the client owes (CLIENTS_PLAN.md §6.5).
            if (task.clientId && await tx.taskCost.count({ where: { taskId: id, notCharged: false } })) throw new Error("TASK_HAS_CHARGES")
            // What its costs took from cash advances goes back on them, as
            // removing each would put it back (CLIENTS_PLAN.md §7.4).
            if (task.companyId) {
                const advanced = await tx.taskCost.findMany({ where: { taskId: id, fromAdvance: { gt: 0 } }, select: { id: true, authorId: true, fromAdvance: true } })
                const costs = advanced.map(c => ({ id: c.id, authorId: c.authorId, part: Number(c.fromAdvance) }))
                // Everyone it changes held at once, in one order, before anything moves.
                await CashAdvanceService.holdForTaskDelete(tx, task.companyId, id, costs)
                await CashAdvanceService.spent(tx, task.companyId, id, costs, 1, { id: userId, name: session.user.name, role: userRole })
                // And what's still held for it joins each one's running
                // balance, while the task is there to say so (CLIENTS_PLAN.md §7.9).
                await CashAdvanceService.movePart(tx, task.companyId, { taskId: id, clientId: null }, "TASK_DELETED", { id: userId, name: session.user.name, role: userRole })
            }

            if (Array.isArray(task.attachments)) {
                try {
                    const filePaths = task.attachments
                        .map((a: any) => a.url?.split('/app-assets/')?.[1])
                        .filter(path => !!path)
                    if (filePaths.length > 0) {
                        await supabase.storage.from('app-assets').remove(filePaths)
                    }
                } catch (e) {
                    console.error("Task attachment cleanup failed:", e)
                }
            }

            const costs = await tx.taskCost.findMany({ where: { taskId: id }, orderBy: { createdAt: 'asc' }, select: { receiptUrl: true, amount: true, description: true, authorName: true, authorId: true } })
            receipts = { urls: costs.map(c => c.receiptUrl), companyId: task.companyId }
            // Rated, the points its ratings gave go back with it (LATER_CHANGES_PLAN.md §7.6).
            if (task.ratingDue) await RatingService.takeBack(tx, 'TASK', id)
            // Its check-ins withdrawn first, as attendance (LATER_CHANGES_PLAN.md §7.24).
            checkInDays = await syncTaskCheckIns(tx, { id, companyId: task.companyId, comments: null }, userId, { gone: true })
            await tx.task.delete({ where: { id } })
            // Its people are told, as an obligation's are; there's nothing left to open.
            const told = task.assignees.map((a: { id: string }) => a.id).filter((person: string) => person !== userId)
            if (told.length > 0) {
                const gone = noticeRow({ key: 'notice_task_deleted', params: { title: task.title } })
                await tx.notification.createMany({ data: told.map((person: string) => ({ userId: person, type: 'TASK_DELETED', ...gone, relatedId: null })) })
            }

            // Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('DELETE_TASK', 'TASK', id, {
                tx,
                companyId: task.companyId,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                // What it was, its costs with it: nothing else keeps them.
                ...changesOf({
                    title: task.title, description: task.description, status: task.status, deadline: task.deadline, extendedTo: task.extendedTo,
                    location: nameOf(task.location), difficulty: task.difficulty, clientId: task.clientId, fees: task.fees, expectedCost: task.expectedCost,
                    assigneeIds: task.assignees.map(a => a.id), createdById: task.createdBy,
                    filenames: Array.isArray(task.attachments) ? task.attachments.flatMap((a: any) => a?.name ? [String(a.name)] : []) : [],
                }, null),
                details: { costs: costs.map(c => ({ amount: Number(c.amount).toFixed(2), purpose: c.description, createdBy: c.authorName, createdById: c.authorId })) }
            })

            return { success: true, id }
        }, LOCK_WAIT)
        await recomputeCheckInDays(checkInDays)
        await removeReceipts(receipts.urls, receipts.companyId)
        return deleted
    }
    /**
     * Reverts a task to IN_PROGRESS.
     */
    static async revert(id: string, session: any, input: ReopenInput) {
        const actor = session.user
        const superAdmin = actor.role === 'SUPER_ADMIN'

        return await prisma.$transaction(async tx => {
            // Check payment, permissions, status and ratings on the same
            // version that will move back. Payment and rating take this lock.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const work = await tx.task.findUnique({
                where: { id },
                include: { company: { select: { timezone: true } }, assignees: { select: { id: true, teamLeaderId: true, status: true } }, formerAssignees: { select: { id: true } } },
            })
            if (!work) throw new Error(superAdmin ? "TASK_NOT_FOUND" : "WORK_REVERT_NOT_ALLOWED")
            if (!mayReopen((permission, target) => can(actor, permission, target), "tasks.revert", work)) {
                throw new Error("WORK_REVERT_NOT_ALLOWED")
            }
            await assertNestedTaskOpen(tx, work)
            if (!canReturnWork(work)) throw new Error("WORK_REVERT_STATUS")
            const { paid, reset } = await this.approvalUndone(tx, work)
            if (paid) throw new Error("WORK_REVERT_TASK_PAID")
            const { reason, days, selected } = readReopenDetails(input, work)
            const assignees = work.assignees.map(a => a.id)
            const pointsDeducted = holdsTypedPoints(work.status, work.ratingDue) ? work.difficulty : 0
            if (work.ratingDue) await RatingService.takeBack(tx, "TASK", id)
            if (pointsDeducted > 0) {
                await tx.user.updateMany({
                    where: { id: { in: assignees } },
                    data: { totalDifficultyPoints: { decrement: pointsDeducted } },
                })
            }

            const updated = await tx.task.update({
                where: { id },
                data: {
                    status: 'IN_PROGRESS',
                    assigneeHandIns: reopenAssigneeHandIns(work.assigneeHandIns, assignees, selected, work.status === "IN_PROGRESS", { at: new Date(), reason }),
                    ...reset,
                    lastStatusUpdateBy: decidedBySaved(actor),
                },
            })
            const extendedTo = days === null ? null : await extendTaskLocked(tx, { ...work, status: updated.status }, {
                days, reason, actorId: actor.id, actorName: actor.name, superAdmin, quiet: selected,
            })

            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(selected, 'TASK_REVERTED',
                reopenedWorkNotice(work, reason, extendedTo, work.company?.timezone || DEFAULT_TIME_ZONE), id, tx)

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('REVERT_TASK', 'TASK', id, {
                tx,
                superAdminId: superAdmin ? actor.id : null,
                userId: superAdmin ? null : actor.id,
                details: {
                    oldStatus: work.status, newStatus: updated.status, pointsDeducted, reason, assigneeIds: selected,
                    ...(work.status === "PENDING_CONFIRMATION" && work.handedInAt && { handedInAt: work.handedInAt.toISOString() }),
                    ...(extendedTo && { from: countingDeadline(work).toISOString(), to: extendedTo.toISOString() }),
                },
            })

            return extendedTo === null ? updated : await tx.task.findUniqueOrThrow({ where: { id } })
        })
    }

    /**
     * What undoing a task's approval meets and changes, as returning the work
     * and rolling its review back (LATER_CHANGES_PLAN.md §7.66) both do:
     * whether something of the work's own was paid, which holds it, and else
     * what goes back on the task beside its status.
     */
    static async approvalUndone(db: Prisma.TransactionClient, work: {
        id: string; paymentStatus: string; totalCost: unknown; memberCosts: unknown; memberPaymentStatus: unknown; formerParts: unknown
        assignees: readonly { id: string }[]; formerAssignees: readonly { id: string }[]
    }): Promise<{ paid: boolean; reset: Pick<Prisma.TaskUncheckedUpdateManyInput, "ratingDue" | "ratingOptional" | "completedUnratedAt" | "formerParts" | "paymentStatus"> }> {
        // What those taken off it were paid for their parts (task transfer
        // in place) was paid for their part, not for this work: it doesn't
        // hold the work, nor is it undone by returning it.
        const formerIds = work.formerAssignees.map(person => person.id)
        // Nor what someone put back on it, their part approved, was paid
        // for what they spent before; their share is the work's again
        // once they spend more on it (Codex on PR 562).
        const rejoined = rejoinedOf(work.formerParts, work.assignees.map(person => person.id))
        const spentSince = rejoined.length > 0
            ? await db.taskCost.findMany({ where: { taskId: work.id, OR: rejoined.map(back => ({ authorId: back.person, createdAt: { gt: back.at } })) }, select: { authorId: true } })
            : []
        const partOnlyIds = [...formerIds, ...rejoined.filter(back => !spentSince.some(cost => cost.authorId === back.person)).map(back => back.person)]
        const workShares = Object.fromEntries(Object.entries(asRecord(work.memberPaymentStatus)).filter(([person]) => !partOnlyIds.includes(person)))
        // Marked paid as it was approved for their parts alone, nothing of
        // the work's own was paid: returned, it's not paid (Codex on PR 562).
        const paidForParts = paidOnlyForParts(work, partOnlyIds)
        // A cost paid back on its own, or queued for a payslip, holds it too (PR 500).
        const workCosts = {
            taskId: work.id,
            AND: [
                ...(formerIds.length > 0 ? [{ OR: [{ authorId: null }, { authorId: { notIn: formerIds } }] }] : []),
                ...rejoined.map(back => ({ OR: [{ authorId: null }, { authorId: { not: back.person } }, { createdAt: { gt: back.at } }] })),
            ],
        }
        const paid = hasPaidTaskCosts({ paymentStatus: paidForParts ? "PENDING_PAYMENT" : work.paymentStatus, memberPaymentStatus: workShares })
            || !!await db.expense.findFirst({ where: { taskCost: workCosts }, select: { id: true } })

        // A part closed with the approval being undone is open again with
        // it; one approved on its own stays approved.
        const parts = partsOf(work.formerParts)
        const closedWithIt = Object.keys(parts).filter(person => parts[person].withTask && formerIds.includes(person))
        for (const person of closedWithIt) parts[person] = { status: "OPEN", ...(parts[person].openedAt ? { openedAt: parts[person].openedAt } : {}) }
        const reopenedParts = closedWithIt.length > 0 ? parts : null
        return {
            paid,
            reset: {
                ratingDue: false,
                ratingOptional: false,
                completedUnratedAt: null,
                ...(reopenedParts && { formerParts: reopenedParts as any }),
                ...(paidForParts && { paymentStatus: 'PENDING_PAYMENT' as const }),
            },
        }
    }

    /**
     * Updates task payment status.
     */
    static async updatePayment(id: string, session: any, data: any) {
        const { paymentStatus, targetUserId } = data ?? {}
        const userRole = session.user.role
        const userId = session.user.id
        // Paid or not, nothing else. Anything else used to be taken as "not
        // paid": the task went back to Approved and every assignee to unpaid,
        // under an audit entry saying the payment had changed.
        if (paymentStatus !== 'PAID' && paymentStatus !== 'PENDING_PAYMENT') throw new Error("INVALID_PAYMENT_STATUS")

        return await prisma.$transaction(async (tx) => {
            const seed = await tx.task.findUnique({ where: { id }, select: { companyId: true } })
            if (!seed) throw new Error("TASK_NOT_FOUND")
            if (userRole !== "SUPER_ADMIN" && seed.companyId !== session.user.companyId) throw new Error("ACCESS_DENIED")
            if (paymentStatus === "PAID" && seed.companyId) await assertConfiguredReimbursementMethods(tx, [seed.companyId], ["CASH"])
            // Held first, as Mark all as paid and rating hold it: a rating given
            // meanwhile is finished before its count is read, so paying again
            // doesn't send rated work back to waiting (review on PR 457).
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR NO KEY UPDATE`
            const task = await tx.task.findUnique({
                where: { id },
                include: {
                    assignees: { select: { id: true, companyId: true, teamLeaderId: true } },
                    // Someone taken off in a transfer is still paid for their part (task transfer in place).
                    formerAssignees: { select: { id: true, companyId: true, teamLeaderId: true } },
                }
            })
            if (!task) throw new Error("TASK_NOT_FOUND")
            if (task.companyId !== seed.companyId) throw new Error("PAYMENT_LIST_CHANGED")

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                const userCompanyId = (session.user as any).companyId
                if (task.companyId !== userCompanyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // Only reviewed work is paid for, as the bulk route already holds:
            // paying a task still in progress marked it Completed, skipping
            // its review. And a per-person payment is for one of its people.
            // Someone taken off it is paid for their part once it's approved
            // (task transfer in place), before the task's own review too: then
            // only their share is marked. Not approved, their share waits.
            const formerIds = task.formerAssignees.map(person => person.id)
            const partOnly = !!targetUserId && !isReviewed(task.status) && formerIds.includes(targetUserId) && partSettled(task.formerParts, targetUserId)
            if (!isReviewed(task.status) && !partOnly) throw new Error("TASK_NOT_REVIEWED")
            if (paymentStatus === "PAID") {
                const shares = asRecord(task.memberCosts)
                const statuses = asRecord(task.memberPaymentStatus)
                const paying = targetUserId ? [targetUserId] : Object.keys(shares).filter(person => shareOwed(shares[person], statuses[person]))
                if (paying.some(person => shareWaitsOnPart(task.formerParts, formerIds, person))) throw new Error("PART_NOT_APPROVED")
            }
            if (targetUserId) {
                const member = [...task.assignees, ...task.formerAssignees].find(a => a.id === targetUserId)
                if (!member) throw new Error("NOT_AN_ASSIGNEE")
                // Within the scope the caller pays at, as a penalty is: on a
                // task shared with someone outside a team payer's team, that
                // person's payment is not theirs to record.
                if (!can(session.user, "tasks.pay", { companyId: task.companyId, userId: member.id, teamLeaderId: member.teamLeaderId })) throw new Error("OUTSIDE_TEAM")
            } else if (![...task.assignees, ...task.formerAssignees].every(member => can(session.user, "tasks.pay", { companyId: task.companyId, userId: member.id, teamLeaderId: member.teamLeaderId }))) {
                // The whole task pays everyone on it, and those moved off it:
                // each must be within the payer's scope too, or a team payer
                // would settle shares that aren't theirs to record.
                throw new Error("OUTSIDE_TEAM")
            }

            const reimbursements = await tx.expense.findMany({
                where: { taskCost: { taskId: id }, ...(targetUserId && { userId: targetUserId }) },
                select: { userId: true },
            })
            const paidMembers = asRecord(task.memberPaymentStatus)
            // Read before the save below changes it in place, for the audit log.
            const shareBefore = targetUserId ? paidMembers[targetUserId] : undefined
            // A part paid before the task's review is paid cost by cost, as the
            // Costs page pays: what was paid stays paid if they're put back on
            // the task and spend more, and is never paid again (Codex on PR 562).
            const partPayment = partOnly && paymentStatus === "PAID"
            if (!partPayment && reimbursements.some(receipt => paymentStatus !== "PAID" || targetUserId || paidMembers[receipt.userId] !== "PAID")) {
                throw new Error("TASK_COST_PAYMENT_RECORDED")
            }
            if (partPayment) await payPartCosts(tx, id, targetUserId, { id: userId, name: session.user.name, role: userRole })

            const updateData: any = {}
            const memberPayments: Record<string, string> = (task.memberPaymentStatus as any) || {}

            // Paid, rated work waits for its rating, unless it's rated already (§7.6).
            const paid = paidRatingState(task, task.ratingDue && (await tx.workRating.count({ where: { taskId: id } })) > 0, new Date())
            if (partPayment) {
                // Their share is marked from what was paid, above: the task is paid after its own review.
            } else if (targetUserId) {
                memberPayments[targetUserId] = paymentStatus
                updateData.memberPaymentStatus = memberPayments
                // Paid once no share is left, as the Costs page and Mark all as paid count it.
                const allPaid = allSharesPaid((task.memberCosts as any) || {}, memberPayments, task.totalCost)
                if (partOnly) {
                    // Their share only: the task is paid after its own review.
                } else if (allPaid) {
                    updateData.paymentStatus = 'PAID'
                    Object.assign(updateData, paid.data)
                } else {
                    updateData.paymentStatus = 'PENDING_PAYMENT'
                    updateData.status = 'APPROVED'
                }
            } else {
                updateData.paymentStatus = paymentStatus
                if (paymentStatus === 'PAID') {
                    Object.assign(updateData, paid.data)
                    const newPayments: any = {}
                    for (const a of [...task.assignees, ...task.formerAssignees]) newPayments[a.id] = 'PAID'
                    updateData.memberPaymentStatus = newPayments
                } else {
                    updateData.status = 'APPROVED'
                    const newPayments: any = {}
                    for (const a of [...task.assignees, ...task.formerAssignees]) newPayments[a.id] = 'PENDING_PAYMENT'
                    updateData.memberPaymentStatus = newPayments
                }
            }

            const updatedTaskRecord = await tx.task.update({ where: { id }, data: updateData })
            if (updateData.paymentStatus === 'PAID' && paid.newlyCompletedUnrated) await tellCompletedUnrated(tx, "TASK", [task])
            // Paid, a rejected task is approved or completed: what anyone
            // still holds for it in cash advances joins their running
            // balance, as at its approval (CLIENTS_PLAN.md §7.9).
            if (task.companyId && isApproved(updateData.status) && !isApproved(task.status)) {
                await CashAdvanceService.movePart(tx, task.companyId, { taskId: id, clientId: null }, "TASK_PAID", { id: userId, name: session.user.name, role: userRole })
            }

            await tx.auditLog.create({
                data: {
                    action: 'UPDATE_PAYMENT_STATUS',
                    entityType: 'TASK',
                    entityId: id,
                    companyId: task.companyId,
                    userId: userRole === 'SUPER_ADMIN' ? null : userId,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    ...changesOf(
                        { paymentStatus: task.paymentStatus, taskStatus: task.status, memberPaymentStatus: shareBefore },
                        { paymentStatus: updatedTaskRecord.paymentStatus, taskStatus: updatedTaskRecord.status, memberPaymentStatus: targetUserId ? asRecord(updatedTaskRecord.memberPaymentStatus)[targetUserId] : undefined },
                    ) as { before?: Prisma.InputJsonObject; after?: Prisma.InputJsonObject },
                    details: { targetUserId }
                }
            })

            return updatedTaskRecord
        })
    }

    /**
     * Deletes a specific item (attachment, cost, note, location) from a task.
     * A cost is found by its row's id (CLIENTS_PLAN.md §4.5), and its entry
     * goes with it; sent as COST_ADDITION, from a page from before 4c, by
     * when it was added.
     */
    static async deleteItem(id: string, session: any, data: any) {
        const { type, itemId } = data
        const userId = session.user.id
        const userRole = session.user.role
        // A cost's receipt, removed from storage once the cost is gone (CLIENTS_PLAN.md §6.2).
        let receipt: string | null = null

        let checkInDays: CheckInDays = []
        const updated = await prisma.$transaction(async (tx) => {
            // Held while its comments are read and written back.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const task = await tx.task.findUnique({ where: { id }, include: { assignees: { select: { id: true } }, formerAssignees: { select: { id: true } } } })
            if (!task) throw new Error("TASK_NOT_FOUND")

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                if (task.companyId !== (session.user as any).companyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            if (task.status !== 'IN_PROGRESS') throw new Error("TASK_NOT_IN_PROGRESS")
            // Someone taken off it takes off only a cost of their part, while
            // it's theirs to change; their check-ins, notes and files on it
            // stay as they left them (task transfer in place).
            const takenOff = !task.assignees.some(person => person.id === userId) && task.formerAssignees.some(person => person.id === userId)
            if (takenOff && (type !== 'COST' && type !== 'COST_ADDITION')) throw new Error("UNAUTHORIZED_ITEM_DELETE")
            // Without one, every entry with no time of its own matched, and
            // all of them went.
            if (typeof itemId !== 'string' || !itemId) throw new Error("ITEM_NOT_FOUND")

            const updateData: any = {}
            let costRow: string | null = null
            // What goes, for the audit log: nothing else keeps it.
            let gone: AuditChanges = {}

            if (type === 'ATTACHMENT') {
                const attachments: any[] = Array.isArray(task.attachments) ? task.attachments : []
                const att = attachments.find((a: any) => a.url === itemId)
                if (!att) throw new Error("ITEM_NOT_FOUND")

                const isAuthor = att.uploadedById === userId
                const isAdmin = can(session.user, "tasks.edit")
                if (!isAuthor && !isAdmin) throw new Error("UNAUTHORIZED_ITEM_DELETE")

                // Physical Deletion
                try {
                    const parts = att.url.split('/app-assets/')
                    if (parts.length > 1) await supabase.storage.from('app-assets').remove([parts[1]])
                } catch (e) {
                    console.error("Task item attachment cleanup failed:", e)
                }

                updateData.attachments = attachments.filter((a: any) => a.url !== itemId)
                gone = changesOf({ fileName: att.name, createdById: att.uploadedById }, null)
            } else if (type === 'COST' || type === 'COST_ADDITION' || type === 'SUBMISSION_NOTE' || type === 'LOCATION_ADDED') {
                const comments: any[] = Array.isArray(task.comments) ? task.comments : []
                const isCost = type === 'COST' || type === 'COST_ADDITION'
                // A cost is its row, which says the task has it.
                const row = type === 'COST' ? await tx.taskCost.findFirst({ where: { id: itemId, taskId: id } }) : null
                if (type === 'COST' && !row) throw new Error("ITEM_NOT_FOUND")
                // Only the one found goes. Costs added together share the
                // time they were added, and all of them used to go, with
                // only the first one's amount taken off the totals.
                const index = type === 'COST'
                    ? comments.findIndex(c => isCostEntry(c) && c.costId === itemId)
                    : comments.findIndex((c: any) => c?.type === type && (c.date === itemId || c.timestamp === itemId))
                if (type !== 'COST' && index < 0) throw new Error("ITEM_NOT_FOUND")
                // Its entry, or, should it have none, the row as one.
                const item = index >= 0 ? comments[index] : { authorId: row!.authorId, amount: Number(row!.amount), costId: row!.id }

                const isAuthor = item.authorId === userId
                const isAdmin = can(session.user, "tasks.edit")
                if (!isAuthor && !isAdmin) throw new Error("UNAUTHORIZED_ITEM_DELETE")
                if (takenOff && !isAuthor) throw new Error("UNAUTHORIZED_ITEM_DELETE")
                // A part handed in or approved holds its costs as they were
                // handed in, for its reviewer and its payment (task transfer in place).
                if (isCost && partHoldsCost(task.formerParts, item.authorId, row?.createdAt ?? item.date)) throw new Error("PART_LOCKED")

                // Its person's costs on this task are paid: taking one off
                // would leave them paid more than they're owed (§4.2).
                const paid: Record<string, string> = (task.memberPaymentStatus as any) || {}
                if (isCost && (task.paymentStatus === 'PAID' || (item.authorId && paid[item.authorId] === 'PAID'))) throw new Error("COST_ALREADY_PAID")
                // Its charge collected from the client, it stays (CLIENTS_PLAN.md §6.5).
                if (isCost && typeof item.costId === 'string') {
                    const cost = await tx.taskCost.findFirst({
                        where: { id: item.costId, taskId: id },
                        select: { collectedAt: true, reimbursement: { select: { id: true } } },
                    })
                    if (cost?.reimbursement) throw new Error("TASK_COST_PAYMENT_RECORDED")
                    if (cost?.collectedAt) throw new Error("COST_CHARGE_COLLECTED")
                }

                if (index >= 0) updateData.comments = comments.filter((_, i) => i !== index)

                // What of it came from its author's cash advance goes back on
                // it, and only the rest comes off what's to be paid back
                // (CLIENTS_PLAN.md §7.4). That's on its row, however the cost
                // was named: by its id, or by its entry's time, which names it.
                const linked = row ?? (isCost && typeof item.costId === 'string' ? await tx.taskCost.findFirst({ where: { id: item.costId, taskId: id } }) : null)
                const advanced = linked ? Number(linked.fromAdvance) : 0
                const owed = cents(Number(item.amount || 0) - advanced)
                if (isCost && owed > 0) {
                    updateData.totalCost = { decrement: owed }
                    const memberCosts: Record<string, number> = (task.memberCosts as any) || {}
                    if (item.authorId && memberCosts[item.authorId]) {
                        memberCosts[item.authorId] = Math.max(0, cents(memberCosts[item.authorId] - owed))
                        updateData.memberCosts = memberCosts
                    }
                }
                if (linked && advanced > 0 && task.companyId) {
                    await CashAdvanceService.spent(tx, task.companyId, id, [{ id: linked.id, authorId: linked.authorId, part: advanced }], 1, { id: userId, name: session.user.name, role: session.user.role })
                }
                if (isCost && typeof item.costId === 'string') costRow = item.costId
                gone = isCost
                    ? changesOf({
                        amount: Number(item.amount || 0).toFixed(2), purpose: linked?.description, createdBy: linked?.authorName, createdById: item.authorId,
                        fromCustody: advanced.toFixed(2), hasAttachment: !!linked?.receiptUrl,
                    }, null)
                    : changesOf({ content: item.text, createdBy: item.author, createdById: item.authorId }, null)
            } else {
                throw new Error("INVALID_ITEM_TYPE")
            }

            const updated = await tx.task.update({ where: { id }, data: updateData })
            // A location taken off it is withdrawn as attendance (LATER_CHANGES_PLAN.md §7.24).
            checkInDays = await syncTaskCheckIns(tx, updated, userId)
            if (costRow) {
                receipt = (await tx.taskCost.findFirst({ where: { id: costRow, taskId: id }, select: { receiptUrl: true } }))?.receiptUrl ?? null
                await tx.taskCost.deleteMany({ where: { id: costRow, taskId: id } })
            }

            // Audit Log
            await tx.auditLog.create({
                data: {
                    action: 'DELETE_TASK_ITEM',
                    entityType: 'TASK',
                    entityId: id,
                    companyId: updated.companyId,
                    userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    ...gone as { before?: Prisma.InputJsonObject },
                    details: { type, itemId }
                }
            })

            return updated
        }, LOCK_WAIT)
        await recomputeCheckInDays(checkInDays)
        await removeReceipts([receipt], updated.companyId)
        return updated
    }

    /**
     * Verifies a location entry.
     */
    static async verifyLocation(id: string, session: any, timestamp: string, status: string) {
        let checkInDays: CheckInDays = []
        const updated = await prisma.$transaction(async (tx) => {
            // Held while its comments are read and written back, as when one is sent.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`
            const task = await tx.task.findUnique({ where: { id } })
            if (!task) throw new Error("TASK_NOT_FOUND")

            const comments: any[] = Array.isArray(task.comments) ? task.comments : []
            const idx = comments.findIndex((c: any) => c.type === 'LOCATION_ADDED' && c.date === timestamp)
            if (idx === -1) throw new Error("ITEM_NOT_FOUND")

            const entry = comments[idx]
            const previousStatus = entry.verificationStatus ?? null
            entry.verificationStatus = status
            entry.autoVerified = false
            const saved = await tx.task.update({ where: { id }, data: { comments } })
            // Marked Correct, it counts as attendance; marked otherwise, it stops (LATER_CHANGES_PLAN.md §7.24).
            checkInDays = await syncTaskCheckIns(tx, saved, session.user.id)
            if (previousStatus !== status) {
                const { AuditLogService } = await import("./audit-log.service")
                await AuditLogService.log("VERIFY_LOCATION", "TASK", id, {
                    tx, ...loggedAs(session.user), details: { timestamp, previousStatus, newStatus: status },
                })
            }
            return saved
        }, LOCK_WAIT)
        await recomputeCheckInDays(checkInDays)
        return updated
    }
    /**
     * Bulk creates tasks.
     */
    static async bulkCreate(tasks: any[], session: any) {
        const userRole = session.user.role
        const userId = session.user.id
        const userCompanyId = session.user.companyId

        return await prisma.$transaction(async (tx) => {
            const results = []
            const notificationsData: any[] = []
            // No task for an owner, held so none is marked one meanwhile (§7.3, step 3b2, PR 428).
            const owners = await holdAssignees(tx, tasks.flatMap(t => t.assigneeIds || []))

            // Pre-fetch company mappings for Super Admin path to avoid N+1
            const assigneeToCompanyMap = new Map<string, string>()
            if (userRole === 'SUPER_ADMIN') {
                const allAssigneeIds = Array.from(new Set(tasks.flatMap(t => t.assigneeIds || [])))
                const users = await tx.user.findMany({
                    where: { id: { in: allAssigneeIds } },
                    select: { id: true, companyId: true }
                })
                users.forEach(u => u.companyId && assigneeToCompanyMap.set(u.id, u.companyId))
            }

            // Same batch pre-fetch for clients — the review modal already
            // resolved/validated these client-side, this is a server-side
            // safety net (same role as the deadline/attachment checks below),
            // not the primary check.
            const clientIds = Array.from(new Set(tasks.map(t => t.clientId).filter(Boolean)))
            const clientMap = new Map<string, { id: string, companyId: string, archivedAt: Date | null }>()
            if (clientIds.length > 0) {
                // Held until the tasks are written, as archiving holds them, so
                // one archived meanwhile is read as it is (CLIENTS_PLAN.md §4.3).
                await tx.$queryRaw`SELECT id FROM "Client" WHERE id = ANY(${clientIds}) ORDER BY id FOR SHARE`
                const clients = await tx.client.findMany({
                    where: { id: { in: clientIds } },
                    select: { id: true, companyId: true, archivedAt: true }
                })
                clients.forEach(v => clientMap.set(v.id, v))
                // One they don't see isn't there, as in the review's list.
                const seen = new Set((await tx.client.findMany({ where: { AND: [{ id: { in: clientIds } }, seenClients(session.user)] }, select: { id: true } })).map(client => client.id))
                for (const client of clients) if (client.companyId === userCompanyId && !seen.has(client.id)) clientMap.delete(client.id)
            }

            // An imported title is the saved one it names, ignoring capitals,
            // in its task's company (CLIENTS_PLAN.md §5.8): saved as picked
            // from the list. An archived one isn't offered, so isn't matched.
            const savedTitles = new Map<string, string>()
            const titles = Array.from(new Set(tasks.map(t => t.title).filter((title): title is string => typeof title === 'string' && title.trim() !== '')))
            if (titles.length > 0) {
                const rows = await tx.$queryRaw<{ id: string; companyId: string; title: string }[]>`
                    SELECT e.id, e."companyId", t.title FROM "ListEntry" e
                    JOIN unnest(${titles}::text[]) AS t(title) ON lower(e.name) = lower(btrim(t.title))
                    WHERE e.kind = 'TASK_TITLE' AND e."archivedAt" IS NULL`
                for (const row of rows) savedTitles.set(`${row.companyId}\u0000${row.title}`, row.id)
            }

            for (const task of tasks) {
                // Each at a location picked on the review screen (CLIENTS_PLAN.md
                // §2.7); a typed one is no more, and its text below takes the
                // place of any the request carried. Its saved title is found
                // here, never taken from the request.
                // Only what an import carries: never its comments, where a
                // location stamped to count as attendance is kept (§7.24, PR 484).
                const { assigneeIds, deadline, clientId, locationId } = task
                const rest = { title: task.title, description: task.description, attachments: task.attachments }
                if (!locationId) throw new Error(`TASK_LOCATION_REQUIRED: ${task.title}`)
                if ((assigneeIds as string[]).some(id => owners.has(id))) throw new Error(`ASSIGNEE_IS_OWNER: ${task.title}`)
                const deadlineDate = new Date(deadline)
                const minDeadline = earliestDeadline()
                if (deadlineDate < minDeadline) throw new Error(`DEADLINE_TOO_SOON: ${task.title}`)

                if (task.attachments && Array.isArray(task.attachments) && task.attachments.length > 20) {
                    throw new Error(`ATTACHMENT_LIMIT: ${task.title}`)
                }

                // difficulty safety clamping/rejection
                const difficulty = typeof task.difficulty === 'number' ? Math.min(Math.max(task.difficulty, 0), 10) : 0

                // Resolve companyId: From map (SA) or session (Admin)
                const taskCompanyId = userRole === 'SUPER_ADMIN'
                    ? (assigneeIds[0] ? assigneeToCompanyMap.get(assigneeIds[0]) : null)
                    : userCompanyId
                checkAttachments(task.attachments, taskCompanyId, userRole === 'SUPER_ADMIN')

                // Client resolution — the same checks as TaskService.create.
                let resolvedClientId: string | null = null
                if (clientId) {
                    const client = clientMap.get(clientId)
                    if (!client) throw new Error(`CLIENT_NOT_FOUND: ${task.title}`)
                    if (userRole !== 'SUPER_ADMIN' && client.companyId !== userCompanyId) {
                        throw new Error(`CROSS_COMPANY_CLIENT: ${task.title}`)
                    }
                    if (userRole === 'SUPER_ADMIN' && taskCompanyId && client.companyId !== taskCompanyId) {
                        throw new Error(`CROSS_COMPANY_CLIENT: ${task.title}`)
                    }
                    if (client.archivedAt) throw new Error(`CLIENT_ARCHIVED: ${task.title}`)
                    resolvedClientId = client.id
                }
                const place = await LocationService.forTask(tx, String(locationId), { companyId: taskCompanyId ?? null, clientId: resolvedClientId })
                    .catch((error: Error) => { throw new Error(`${error.message}: ${task.title}`) })

                const createdTask = await (tx.task as any).create({
                    data: {
                        ...rest,
                        location: place.text,
                        locationId: place.id,
                        clientId: resolvedClientId,
                        // rest.attachments may still arrive as a JSON string from
                        // the bulk-import payload (same shape as the single-task
                        // create path) — normalize the same way.
                        ...(rest.attachments !== undefined ? { attachments: normalizeJsonInput(rest.attachments) } : {}),
                        status: "PENDING",
                        deadline: deadlineDate,
                        difficulty: difficulty,
                        createdBy: userRole === 'SUPER_ADMIN' ? null : userId,
                        companyId: taskCompanyId,
                        titleEntryId: taskCompanyId ? savedTitles.get(`${taskCompanyId}\u0000${task.title}`) ?? null : null,
                        assignees: {
                            connect: assigneeIds.map((id: string) => ({ id }))
                        }
                    }
                })
                results.push(createdTask)

                for (const aid of assigneeIds) {
                    notificationsData.push({
                        userId: aid,
                        type: "TASK_ASSIGNED",
                        ...noticeRow({ key: 'notice_task_imported', params: { title: task.title } }),
                        relatedId: createdTask.id
                    })
                }
            }

            if (notificationsData.length > 0) {
                await tx.notification.createMany({ data: notificationsData })
            }

            // Audit Log
            await tx.auditLog.create({
                data: {
                    action: 'BULK_CREATE_TASKS',
                    entityType: 'TASK',
                    entityId: 'BATCH',
                    companyId: onlyOne(results.map(t => t.companyId)),
                    userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    links: results.map(t => ({ type: "TASK", id: t.id })),
                    details: { count: results.length, taskTitles: results.map(t => t.title) }
                }
            })

            return results
        }, { timeout: 30000 })
    }

    /**
     * Bulk updates task payment status.
     *
     * With a member, pays only that member's share of each task, as the Costs
     * page lists one employee's costs (CLIENTS_PLAN.md §1). A task is paid once
     * no share of it is left to pay.
     *
     * With `confirmed`, the digest of what the person was shown (§4.1), what
     * the tasks owe is checked against it again while they're held, so
     * nothing changed since is paid unseen.
     */
    static async bulkUpdatePayment(taskIds: string[], session: any, memberId?: string, confirmed?: string) {
        const userId = session.user.id
        const userRole = session.user.role

        return await prisma.$transaction(async (tx) => {
            const whereClause: Prisma.TaskWhereInput = { id: { in: taskIds }, paymentStatus: "PENDING_PAYMENT" }
            if (userRole !== "SUPER_ADMIN") whereClause.companyId = session.user.companyId
            // On the team's work, people taken off it among it (task transfer in place).
            if (scopesToTeam(session.user, "tasks.pay")) and(whereClause, onTaskOrTakenOff(teamMemberWhere(userId)))

            const before = await tx.task.findMany({ where: whereClause, select: { id: true, companyId: true } })
            const companyOf = new Map(before.map(task => [task.id, task.companyId]))
            const companies = [...new Set(before.flatMap(task => task.companyId ? [task.companyId] : []))].sort()
            await assertConfiguredReimbursementMethods(tx, companies, ["CASH"])
            // Held, in one order, until this commits: a share paid or a cost
            // added meanwhile is read here, not overwritten with what was
            // read before it.
            await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ANY(${taskIds}) ORDER BY id FOR NO KEY UPDATE`
            if (confirmed !== undefined) {
                const held = await tx.task.findMany({ where: { id: { in: taskIds }, paymentStatus: 'PENDING_PAYMENT' }, select: { id: true, totalCost: true, memberCosts: true, memberPaymentStatus: true } })
                if (snapshotOf(held, memberId).digest !== confirmed) throw new Error("PAYMENT_LIST_CHANGED")
            }

            const tasks = await tx.task.findMany({
                where: whereClause,
                select: { id: true, companyId: true, status: true, title: true, totalCost: true, memberCosts: true, memberPaymentStatus: true, formerParts: true, ratingDue: true, ratingOptional: true, completedUnratedAt: true, _count: { select: { ratings: true } }, assignees: { select: { id: true, teamLeaderId: true } }, formerAssignees: { select: { id: true, teamLeaderId: true } } } as any
            })

            if ((tasks as unknown as { id: string; companyId: string | null }[]).some(task => companyOf.get(task.id) !== task.companyId)) throw new Error("PAYMENT_LIST_CHANGED")
            if (tasks.length !== taskIds.length && userRole !== 'SUPER_ADMIN') {
                throw new Error("SOME_TASKS_NOT_FOUND_OR_ACCESS_DENIED")
            }

            const reimbursements = await tx.expense.findMany({
                where: { taskCost: { taskId: { in: (tasks as unknown as { id: string }[]).map(task => task.id) } }, ...(memberId && { userId: memberId }) },
                select: { userId: true, taskCost: { select: { taskId: true } } },
            })
            const paidByTask = new Map((tasks as unknown as { id: string; memberPaymentStatus: unknown }[]).map(task => [task.id, asRecord(task.memberPaymentStatus)]))
            if (reimbursements.some(receipt => receipt.taskCost && paidByTask.get(receipt.taskCost.taskId)?.[receipt.userId] !== "PAID")) {
                throw new Error("TASK_COST_PAYMENT_RECORDED")
            }

            const paidTasks: string[] = []
            // Completed here, from not decided: their cash advance money moves below.
            const decided: { companyId: string; part: { taskId: string; clientId: null } }[] = []
            for (const task of tasks as any[]) {
                const mCosts: Record<string, number> = task.memberCosts || {}
                const paid = paidRatingState(task, task.ratingDue && task._count?.ratings > 0, new Date())
                // A share of someone taken off it waits until their part is approved (task transfer in place).
                const formerIds: string[] = task.formerAssignees.map((a: any) => a.id)

                if (memberId) {
                    const member = [...task.assignees, ...task.formerAssignees].find((a: any) => a.id === memberId)
                    const payments: Record<string, string> = { ...(task.memberPaymentStatus || {}) }
                    if (!member || !shareOwed(mCosts[memberId], payments[memberId])) continue
                    // Within the payer's scope, as paying one person's share
                    // from the task's page is.
                    if (!can(session.user, "tasks.pay", { companyId: task.companyId, userId: member.id, teamLeaderId: member.teamLeaderId })) throw new Error("OUTSIDE_TEAM")
                    if (shareWaitsOnPart(task.formerParts, formerIds, memberId)) throw new Error("PART_NOT_APPROVED")

                    payments[memberId] = 'PAID'
                    const allPaid = allSharesPaid(mCosts, payments, task.totalCost)
                    await tx.task.update({
                        where: { id: task.id },
                        data: {
                            memberPaymentStatus: payments,
                            // Paid, rated work waits for its rating, unless it's rated already (§7.6).
                            ...(allPaid && { paymentStatus: 'PAID', ...paid.data }),
                            updatedAt: new Date()
                        } as any
                    })
                    if (allPaid && paid.newlyCompletedUnrated) await tellCompletedUnrated(tx, "TASK", [task])
                    if (allPaid && task.companyId && !isApproved(task.status)) decided.push({ companyId: task.companyId, part: { taskId: task.id, clientId: null } })
                    paidTasks.push(task.id)
                    continue
                }

                // Every share still owed is paid here, so each person holding
                // one is within the payer's scope, as paying a whole task from
                // its page is: a former team's payer pays only their people's
                // shares (task transfer in place).
                const people = [...task.assignees, ...task.formerAssignees]
                const owing = asRecord(task.memberPaymentStatus)
                const owed = Object.keys(mCosts).filter(uid => shareOwed(mCosts[uid], owing[uid]))
                if (!owed.every(uid => can(session.user, "tasks.pay", { companyId: task.companyId, userId: uid, teamLeaderId: people.find((a: any) => a.id === uid)?.teamLeaderId ?? null }))) throw new Error("OUTSIDE_TEAM")
                if (owed.some(uid => shareWaitsOnPart(task.formerParts, formerIds, uid))) throw new Error("PART_NOT_APPROVED")

                // Mark all members as PAID
                const newMemberPaymentStatus: Record<string, string> = {}
                Object.keys(mCosts).forEach(uid => {
                    newMemberPaymentStatus[uid] = 'PAID'
                })

                await tx.task.update({
                    where: { id: task.id },
                    data: {
                        paymentStatus: 'PAID',
                        ...paid.data,
                        memberPaymentStatus: newMemberPaymentStatus,
                        updatedAt: new Date() // Force timestamp update for history
                    } as any
                })
                if (paid.newlyCompletedUnrated) await tellCompletedUnrated(tx, "TASK", [task])
                if (task.companyId && !isApproved(task.status)) decided.push({ companyId: task.companyId, part: { taskId: task.id, clientId: null } })
                paidTasks.push(task.id)
            }
            // A rejected task paid is completed: what anyone holds for it in
            // cash advances joins their running balance, as at an approval
            // (CLIENTS_PLAN.md §7.9). All the tasks are held above; everyone's
            // advance is held once, in one order.
            await CashAdvanceService.moveParts(tx, decided, "TASK_PAID", { id: userId, name: session.user.name, role: userRole })

            await tx.auditLog.create({
                data: {
                    action: 'BULK_UPDATE_PAYMENT_STATUS',
                    entityType: 'TASK',
                    entityId: 'BULK',
                    companyId: onlyOne(companies),
                    userId: userRole === 'SUPER_ADMIN' ? null : userId,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    // Those it paid, of the ones picked: the rest had nothing left to pay.
                    links: paidTasks.map(id => ({ type: "TASK", id })),
                    details: { taskIds, count: paidTasks.length, paymentStatus: 'PAID', ...(memberId && { targetUserId: memberId }) }
                }
            })

            return { count: paidTasks.length }
        })
    }
}
