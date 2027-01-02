import { TASK_NOTE_MAX } from "@/lib/new-task"
import { reassignedHandIns, recordAssigneeHandIn, reopenAssigneeHandIns, requestAssigneeHandIns, requiredAssigneeIds } from "@/lib/assignee-hand-ins"
import { prisma } from "@/lib/prisma"
import { decidedBySaved } from "@/lib/decided-by"
import type { NoticeParam } from "@/lib/notice"
import { sessionParam } from "@/lib/notice-names"
import { can, canCompanyWide } from "@/lib/permissions/can"
import { holdersOf } from "@/lib/permissions/holders"
import { scopesToTeam } from "@/lib/team-scope"
import { obligationsToApprove } from "@/lib/to-decide"
import { isTeamWork } from "@/lib/security"
import { holdsTypedPoints } from "@/lib/rating"
import { lockRatingApproval, tellCompletedUnrated } from "./optional-rating.service"
import { canReopenStatus, canReturnWork, mayReopen, readReopenDetails, reopenedWorkNotice, type ReopenInput } from "@/lib/work-reopen"
import { RatingService } from "./rating.service"
import { checkAssignees } from "./assignee-guard"
import { holdAssignees } from "./owner.service"
import { clientFor, holdClientInUse } from "./client-in-use"
import type { Prisma } from "@prisma/client"
import { nextRepeat, seriesAfterEdit, type NextRepeat } from "@/lib/recurrence"
import { canEditObligationDetails, obligationDetailsEditable } from "@/lib/obligation-edit"
import { loggedAs } from "@/lib/client-session"
import type { CreateObligationInput, EditObligationDetailsInput } from "../validations/obligation.schema"
import { supabase } from "@/lib/storage"
import { earliestDeadline } from "@/lib/deadline"
import { rejectionReasonOf } from "@/lib/obligation-reject"
import { obligationChanges } from "@/lib/obligation-changes"
import { changesOf } from "@/lib/audit-changes"
import { countingDeadline, extendDaysOf, extendedDeadline, EXTEND_REASON_MAX, redoDaysOf } from "@/lib/deadline-extension"
import { calendarDateStr, DEFAULT_TIME_ZONE } from "@/lib/time"
import { checkAttachments } from "@/lib/attachment-files"

/** The codes this service's routes already map. */
const CREATE_CODES = {
    NOT_FOUND: "ASSIGNEE_NOT_FOUND",
    CROSS_COMPANY: "CROSS_COMPANY_ASSIGNMENT_FORBIDDEN",
    ADMIN_TARGET: "TEAM_LEADER_CANNOT_ASSIGN_TO_ADMIN",
    OUTSIDE_TEAM: "TEAM_LEADER_CANNOT_ASSIGN_OUTSIDE_TEAM",
    OWNER: "ASSIGNEE_IS_OWNER",
    // Only a transfer refuses this (assignee-guard.ts); here for the type.
    NOT_AT_WORK: "ASSIGNEE_NOT_FOUND",
} as const

const REASSIGN_CODES = {
    NOT_FOUND: "ASSIGNEE_NOT_FOUND",
    CROSS_COMPANY: "CROSS_COMPANY_ASSIGNMENT_FORBIDDEN",
    ADMIN_TARGET: "TL_CANNOT_REASSIGN_TO_ADMIN",
    OUTSIDE_TEAM: "TL_CANNOT_REASSIGN_OUTSIDE_TEAM",
    OWNER: "ASSIGNEE_IS_OWNER",
    // Only a transfer refuses this (assignee-guard.ts); here for the type.
    NOT_AT_WORK: "ASSIGNEE_NOT_FOUND",
} as const

/** Every status an obligation can be in (the column is free text). */
const OBLIGATION_STATUSES = ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'COMPLETED', 'APPROVED', 'AWAITING_RATING', 'REJECTED', 'ARCHIVED']
/**
 * The ones an assignee moves their own obligation to, as the screens offer.
 * Not Completed: that's for its rating once it's approved (LATER_CHANGES_PLAN.md
 * §7.6), or an editor settling one whose person was deleted.
 */
const ASSIGNEE_STATUSES = ['IN_PROGRESS', 'PENDING_CONFIRMATION']

/** How many of one series the overnight run makes at most, catching up (§7.39). */
export const CATCH_UP = 31

/** Decided or done: nobody moves these, so marking an owner waits on their next one. */
const SETTLED_STATUSES = ['COMPLETED', 'APPROVED', 'AWAITING_RATING', 'REJECTED']

/**
 * Repeating obligations whose next one isn't made yet, each with what it
 * takes, its deadline first (lib/recurrence.ts, nextRepeat); `where` narrows
 * which. Never one whose repeating was stopped (§7.86).
 *
 * Overnight (`dueBy`, now): every one whose deadline has passed, whatever its
 * status, archived ones left out (LATER_CHANGES_PLAN.md §7.33, 33a): the
 * next one is made at the last one's deadline, as a new one, so one left
 * waiting for approval, or rejected, no longer stops its series.
 *
 * Without `dueBy`, for marking someone an owner (§7.3, step 3b2, PR 428): the
 * settled ones, before their deadline too, whose next will be made for them;
 * the open ones are counted as open work, to be moved.
 *
 * A next one keeps the one it was made from (`repeatOfId`), so it's made
 * once whatever its title becomes; one made before that link is matched by
 * its title, company, client and next deadline. Only one with no link of its
 * own: another series' next of the same title and date, for another client,
 * isn't this one's (§7.86). A date picked by hand is for one still to make,
 * so it's matched with none. Months and years are clamped instead of
 * overflowing, and a recurrence with no next instance yields null and is
 * dropped rather than repeating its own deadline.
 */
export async function stillToRecur(db: Prisma.TransactionClient, where: Prisma.ObligationWhereInput, dueBy?: Date) {
    return withNext(db, { ...where, ...(dueBy ? { status: { not: 'ARCHIVED' }, deadline: { lte: dueBy } } : { status: { in: SETTLED_STATUSES } }) })
}

/** Every one that will have a next one, its deadline passed or not, archived ones left out: what the renewals register lists (§7.86). */
export async function stillRenewing(db: Prisma.TransactionClient, where: Prisma.ObligationWhereInput) {
    return withNext(db, { AND: [where, { status: { not: 'ARCHIVED' } }] })
}

async function withNext(db: Prisma.TransactionClient, where: Prisma.ObligationWhereInput) {
    const candidates = await db.obligation.findMany({
        where: {
            ...where,
            recurrence: { not: 'ONE_TIME' },
            repeatStoppedAt: null,
            repeatedAs: { is: null },
        },
        include: { assignees: { select: { id: true, teamLeaderId: true } } },
        orderBy: { createdAt: 'asc' },
    })
    const due = candidates.flatMap(obl => {
        const next = nextRepeat(obl)
        return next ? [{ obl, next }] : []
    })
    const usual = due.filter(({ obl }) => !obl.nextDeadline)
    if (usual.length === 0) return due
    const made = await db.obligation.findMany({
        where: { repeatOfId: null, OR: usual.map(({ obl, next }) => ({ title: obl.title, companyId: obl.companyId, clientId: obl.clientId, deadline: next.deadline })) },
        select: { title: true, companyId: true, clientId: true, deadline: true },
    })
    return due.filter(({ obl, next }) => !!obl.nextDeadline || !made.some(inst =>
        inst.title === obl.title && inst.companyId === obl.companyId && inst.clientId === obl.clientId && inst.deadline.getTime() === next.deadline.getTime()))
}

type Db = Prisma.TransactionClient

/** The one an obligation was made from is another than the one held for deleting it: delete starts again. */
class SeriesMoved extends Error {}

/**
 * A repeating obligation's next one, for these people: a new one made from
 * the last, its next deadline with what it keeps of the series (§7.86),
 * Pending, linked to it so it's made once (§7.33, 33a). By the overnight run,
 * as the system's in the audit log, and by marking someone an owner, who
 * picks someone for their place in it.
 */
export async function makeRepeat(db: Db, obl: { id: string; title: string; description: string; companyId: string | null; recurrence: Prisma.ObligationCreateInput['recurrence']; difficulty: number; clientId: string | null; createdById: string | null }, next: NextRepeat, people: string[], by: { userId: string | null; superAdminId: string | null } = { userId: null, superAdminId: null }): Promise<string> {
    const created = await db.obligation.create({
        data: {
            title: obl.title,
            description: obl.description,
            companyId: obl.companyId,
            deadline: next.deadline,
            repeatBase: next.repeatBase,
            repeatDay: next.repeatDay,
            recurrence: obl.recurrence,
            difficulty: obl.difficulty,
            // Its client, archived since or not, so it's still
            // clear whose it is (LATER_CHANGES_PLAN.md §7.7, 7a).
            clientId: obl.clientId,
            status: 'PENDING',
            attachments: null,
            // Who assigned it, and the one it was made from, so it's made once (§7.33, 33a).
            createdById: obl.createdById,
            repeatOfId: obl.id,
            assignees: { connect: people.map(id => ({ id })) },
        },
        select: { id: true },
    })
    const { AuditLogService } = await import("./audit-log.service")
    await AuditLogService.log("CREATE_OBLIGATION", "OBLIGATION", created.id, {
        tx: db, ...by, companyId: obl.companyId,
        ...changesOf(null, { title: obl.title, description: obl.description, deadline: next.deadline, recurrence: obl.recurrence, difficulty: obl.difficulty, clientId: obl.clientId, assigneeIds: people }),
        links: [{ type: "OBLIGATION", id: obl.id }],
        details: { repeatOfId: obl.id },
    })
    return created.id
}

/**
 * Whoever may approve one handed in, as expenses find theirs: the company's
 * holders of Approve obligations for the company, and the Team Leaders of
 * those on it who hold it for their team. Never whoever handed it in, nor
 * anyone on it holding it for the company, who may not decide their own
 * (LATER_CHANGES_PLAN.md §7.33, 33a); `tell` leaves out whoever handed it
 * in. Never the Super Admin.
 */
async function approversOf(db: Db, companyId: string, people: { id: string; teamLeaderId: string | null }[]): Promise<string[]> {
    const leaders = [...new Set(people.map(p => p.teamLeaderId).filter((id): id is string => !!id))]
    const rows = await db.user.findMany({
        where: {
            companyId,
            OR: [
                { AND: [holdersOf("obligations.approve", "COMPANY"), { id: { notIn: people.map(p => p.id) } }] },
                ...(leaders.length > 0 ? [{ id: { in: leaders }, ...holdersOf("obligations.approve", "TEAM") }] : []),
            ],
        },
        select: { id: true },
    })
    return rows.map(r => r.id)
}

/** Tells these people, but whoever did it, of an obligation (§7.33, 33a). */
async function tell(db: Db, people: string[], actorId: string, type: string, key: string, params: Record<string, NoticeParam>, relatedId: string | null) {
    const told = people.filter(id => id !== actorId)
    if (told.length === 0) return
    const { NotificationService } = await import("./notification.service")
    await NotificationService.notifyMany(told, type, { key: key as never, params }, relatedId ?? undefined, db)
}

/** An obligation as extending it reads it, under its lock (LATER_CHANGES_PLAN.md §7.34). */
export type ExtendableObligation = NonNullable<Awaited<ReturnType<typeof lockedForExtending>>>

/** Takes the obligation's lock, then reads it as extending it needs. */
export async function lockedForExtending(tx: Db, id: string) {
    await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
    return tx.obligation.findUnique({
        where: { id },
        select: {
            id: true, title: true, status: true, deadline: true, extendedTo: true, companyId: true,
            company: { select: { timezone: true } },
            assignees: { select: { id: true, teamLeaderId: true } },
        },
    })
}

/**
 * Extends an obligation whose lock the caller holds, after checking who may:
 * Extend deadline (34a-1), and an approved request for more time (34b-1).
 * While it's Pending or In progress and the date that counts has passed, by
 * whole days from today at the deadline's time on the company's clock. One
 * write that holds only while nobody extended or moved it meanwhile; its people
 * told, never whoever extended it, nor those `quiet` names (told otherwise);
 * an audit line with the days, the new date and the reason. The new date.
 */
export async function extendLocked(tx: Db, current: ExtendableObligation, how: {
    days: number; reason: string; actorId: string; superAdmin: boolean; quiet?: string[]; requestId?: string
}): Promise<Date> {
    if (!["PENDING", "IN_PROGRESS"].includes(current.status)) throw new Error("NOT_EXTENDABLE")
    const now = new Date()
    if (countingDeadline(current).getTime() > now.getTime()) throw new Error("NOT_PAST_DEADLINE")

    const timeZone = current.company?.timezone || DEFAULT_TIME_ZONE
    const to = extendedDeadline(current, how.days, timeZone, now)
    // Held by the lock; the guard stays, for anything that writes without taking it.
    const moved = await tx.obligation.updateMany({
        where: { id: current.id, extendedTo: current.extendedTo, status: current.status },
        data: { extendedTo: to },
    })
    if (moved.count === 0) throw new Error("OBLIGATION_CHANGED")
    const told = current.assignees.map(a => a.id).filter(person => person !== how.actorId && !(how.quiet ?? []).includes(person))
    if (told.length > 0) {
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notifyMany(told, "OBLIGATION_EXTENDED",
            { key: "notice_obligation_extended" as never, params: { title: current.title, date: { date: `${calendarDateStr(to, timeZone)}T00:00:00.000Z` } } },
            current.id, tx)
    }
    const { AuditLogService } = await import("./audit-log.service")
    await AuditLogService.log("EXTEND_OBLIGATION", "OBLIGATION", current.id, {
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

/** How far ahead an obligation is reminded: up to a day before it's due (§7.34, 34c). */
const REMIND_AHEAD_MS = 24 * 60 * 60 * 1000

export class ObligationService {
    static async create(input: CreateObligationInput, session: any) {
        const userRole = session.user.role
        const creatorCompanyId = (session.user as any).companyId
        const { title, description, assigneeIds, deadline, recurrence, difficulty, attachments, clientId } = input

        if (!can(session.user, "obligations.create")) throw new Error("EMPLOYEES_CANNOT_CREATE_OBLIGATIONS")

        // 1. Assignee & Company Validation
        if (userRole !== 'SUPER_ADMIN') {
            if (!creatorCompanyId) throw new Error("USER_NO_COMPANY")

            const verdict = await checkAssignees(assigneeIds, session, "obligations.create")
            if (!verdict.ok) throw new Error(CREATE_CODES[verdict.reason])
        }

        // 2. Deadline Safety Check (3-hour buffer)
        const deadlineDate = new Date(deadline)
        const minDeadline = earliestDeadline()
        if (deadlineDate < minDeadline) throw new Error("DEADLINE_TOO_SOON")

        // 3. Attachment Count Limit
        if (attachments && Array.isArray(attachments) && attachments.length > 20) {
            throw new Error("ATTACHMENT_LIMIT_EXCEEDED")
        }

        // 2. Resolve Company ID
        let targetCompanyId = creatorCompanyId
        if (userRole === 'SUPER_ADMIN' && assigneeIds.length > 0) {
            const firstAssignee = await prisma.user.findUnique({
                where: { id: assigneeIds[0] },
                select: { companyId: true }
            })
            if (firstAssignee) targetCompanyId = firstAssignee.companyId
        }
        checkAttachments(attachments, targetCompanyId, userRole === 'SUPER_ADMIN')

        // Its client, optional, as a task's is (LATER_CHANGES_PLAN.md §7.7,
        // 7a): there, the obligation's company's, and not archived.
        const resolvedClientId = clientId ? await clientFor(clientId, targetCompanyId, session.user) : null

        // 3. Create, for no owner, held so none is marked one meanwhile (§7.3,
        // step 3b2, PR 428), and its client held until it's written, so one
        // archived meanwhile is refused.
        return await prisma.$transaction(async (tx) => {
            if ((await holdAssignees(tx, assigneeIds)).size > 0) throw new Error("ASSIGNEE_IS_OWNER")
            if (resolvedClientId) await holdClientInUse(tx, resolvedClientId)
            const created = await tx.obligation.create({
                data: {
                    title,
                    description,
                    companyId: targetCompanyId,
                    clientId: resolvedClientId,
                    assignees: {
                        connect: assigneeIds.map(id => ({ id }))
                    },
                    deadline: deadlineDate,
                    recurrence: recurrence || 'ONE_TIME',
                    difficulty: difficulty || 0,
                    attachments: attachments ? JSON.stringify(attachments) : null,
                    status: 'PENDING',
                    // Obligation.createdById's FK targets User only — a Super
                    // Admin's id lives in a separate table. Same guard
                    // Task.create()/Client.create() use for the identical reason.
                    createdById: userRole === 'SUPER_ADMIN' ? null : session.user.id
                }
            })
            // Its people are told it's theirs (§7.33, 33a).
            await tell(tx, assigneeIds, session.user.id, 'OBLIGATION_ASSIGNED', 'notice_obligation_given', { title }, created.id)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("CREATE_OBLIGATION", "OBLIGATION", created.id, {
                tx, ...loggedAs(session.user), companyId: targetCompanyId,
                ...changesOf(null, { title, description, deadline: deadlineDate, recurrence: created.recurrence, difficulty: created.difficulty, clientId: resolvedClientId, assigneeIds }),
                details: { attachments: Array.isArray(attachments) ? attachments.length : 0 },
            })
            return created
        })
    }

    /**
     * Extending its deadline once it has passed (LATER_CHANGES_PLAN.md §7.34,
     * 34a-1): by whoever holds Extend obligations' deadlines over it (a team's
     * reaches the team's), while it's Pending or In progress, 1 to 30 days
     * from today at the deadline's time on the company's clock. The deadline as
     * set stays; the extension is kept beside it, in one write that holds only
     * while nobody extended it meanwhile. Its people are told, never whoever
     * extended it; the audit log keeps who, the days, the new date and why.
     */
    static async extend(id: string, input: { days?: unknown; reason?: unknown }, session: any) {
        const userId: string = session.user.id
        const days = extendDaysOf(input.days)
        if (days === null) throw new Error("EXTEND_DAYS_INVALID")
        const reason = typeof input.reason === "string" ? input.reason.trim() : ""
        if (reason.length > EXTEND_REASON_MAX) throw new Error("EXTEND_REASON_TOO_LONG")

        return prisma.$transaction(async (tx) => {
            // Read, checked and written under the obligation's lock, as an update is: one reassigned
            // or moved meanwhile is checked, and told, as it now is (review on PR 477).
            const current = await lockedForExtending(tx, id)
            if (!current) throw new Error("OBLIGATION_NOT_FOUND")
            const superAdmin = session.user.role === "SUPER_ADMIN"
            if (!superAdmin && current.companyId !== session.user.companyId) throw new Error("ACCESS_DENIED")
            if (!superAdmin && (!can(session.user, "obligations.extend")
                || (scopesToTeam(session.user, "obligations.extend") && !isTeamWork(current.assignees, userId)))) throw new Error("ACCESS_DENIED")
            const to = await extendLocked(tx, current, { days, reason, actorId: userId, superAdmin })
            return { id, extendedTo: to }
        })
    }

    /**
     * Opened by its person, a Pending one moves to In progress, with an audit
     * log (§7.33, 33c-4). One write, only while it's still Pending and
     * theirs, so opening it again, or in two tabs at once, logs it once.
     * True when it moved.
     */
    static async opened(id: string, session: any): Promise<boolean> {
        const userId = session.user.id
        return await prisma.$transaction(async (tx) => {
            const moved = await tx.obligation.updateMany({
                where: { id, status: 'PENDING', assignees: { some: { id: userId } } },
                data: { status: 'IN_PROGRESS' },
            })
            if (moved.count === 0) return false
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('UPDATE_OBLIGATION', 'OBLIGATION', id, {
                tx,
                userId: session.user.role !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: session.user.role === 'SUPER_ADMIN' ? userId : null,
                details: { status: { from: 'PENDING', to: 'IN_PROGRESS' }, onOpening: true },
            })
            return true
        })
    }

    static async editDetails(id: string, input: EditObligationDetailsInput, session: any) {
        if (!can(session.user, "obligations.edit_details")) throw new Error("ACCESS_DENIED")
        return prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
            const current = await tx.obligation.findUnique({
                where: { id }, include: { assignees: { select: { id: true, teamLeaderId: true } } },
            })
            if (!current) throw new Error("OBLIGATION_NOT_FOUND")
            if (!canEditObligationDetails(session.user, current)) throw new Error("ACCESS_DENIED")
            // Closed first: decided while the form was open also changes its version, and that it's decided is what to say (Codex review on PR 511).
            if (!obligationDetailsEditable(current.status)) throw new Error("OBLIGATION_DETAILS_LOCKED")
            if (current.updatedAt.getTime() !== Date.parse(input.updatedAt)) throw new Error("OBLIGATION_CHANGED")

            const deadline = new Date(input.deadline)
            const deadlineChanged = deadline.getTime() !== current.deadline.getTime()
            if (deadlineChanged && deadline < earliestDeadline()) throw new Error("DEADLINE_TOO_SOON")
            // Stopped for good (§7.86): how often it repeats is no longer a choice.
            if (current.repeatStoppedAt && input.recurrence !== current.recurrence) throw new Error("REPEAT_STOPPED")
            const clientId = input.clientId === undefined ? current.clientId : input.clientId
            if (clientId !== current.clientId) {
                if (!can(session.user, "clients.view")) throw new Error("ACCESS_DENIED")
                if (clientId) {
                    await clientFor(clientId, current.companyId, session.user, tx)
                    await holdClientInUse(tx, clientId)
                }
            }
            const data = {
                title: input.title, description: input.description, difficulty: input.difficulty,
                recurrence: input.recurrence, deadline, clientId,
                extendedTo: deadlineChanged ? null : current.extendedTo,
            }
            const changes = Object.fromEntries(Object.entries(data).flatMap(([field, to]) => {
                const from = current[field as keyof typeof data]
                const value = (item: typeof from) => item instanceof Date ? item.toISOString() : item
                return value(from) === value(to) ? [] : [[field, { from: value(from), to: value(to) }]]
            }))
            if (!Object.keys(changes).length) return { id, updatedAt: current.updatedAt }
            // What it keeps of its series, and a next date picked by hand, as the edit leaves them (§7.86).
            const series = seriesAfterEdit(current, { deadline, recurrence: input.recurrence })
            const nextWas = current.nextDeadline?.toISOString() ?? null, nextIs = series.nextDeadline?.toISOString() ?? null
            const saved = await tx.obligation.update({
                where: { id }, data: { ...data, ...series, ...(deadlineChanged && { remindedAt: null }),
                    updatedAt: new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1)) },
                select: { id: true, updatedAt: true },
            })
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("UPDATE_OBLIGATION", "OBLIGATION", id, {
                tx, ...loggedAs(session.user), details: { changes: { ...changes, ...(nextWas !== nextIs && { nextDeadline: { from: nextWas, to: nextIs } }) } },
            })
            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(current.assignees.map(person => person.id), "OBLIGATION_EDITED",
                { key: "notice_obligation_edited", params: { title: data.title } }, id, tx)
            return saved
        })
    }

    static async update(id: string, input: any, session: any) {
        const { status, newAttachments, assigneeIds } = input
        // The column is free text, so anything sent used to be stored.
        if (status !== undefined && status !== null && !OBLIGATION_STATUSES.includes(status)) throw new Error("INVALID_STATUS")
        const userId = session.user.id
        const userRole = session.user.role
        const userName = session.user.name

        return await prisma.$transaction(async (tx) => {
            if (status === "APPROVED") await lockRatingApproval(tx, "OBLIGATION", id)
            // Held first, so who it has is read as it is, not as another change left it a moment ago (PR 428).
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
            const current = await tx.obligation.findUnique({
                where: { id },
                include: { assignees: true, company: { select: { timezone: true, obligationRatingOptional: true } } }
            })
            if (!current) throw new Error("OBLIGATION_NOT_FOUND")

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                if (current.companyId !== (session.user as any).companyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // 1. Authorization, by what is done to it (PR 367): reassigning
            // hands it to other people; moving it along sets a status its
            // person can't, and takes off files someone else added (two
            // permissions since LATER_CHANGES_PLAN.md §7.33, 33c-1); approving
            // decides it. Each held for a team reaches the team's obligations
            // only, however widely the role may see them.
            const holds = (permission: "obligations.edit" | "obligations.move" | "obligations.approve") => can(session.user, permission)
                && (!scopesToTeam(session.user, permission) || isTeamWork(current.assignees, userId))
            const isEditor = holds("obligations.edit")
            const isMover = holds("obligations.move")
            const isApprover = holds("obligations.approve")
            const isAssignee = current.assignees.some((a: any) => a.id === userId)
            if (!isEditor && !isMover && !isApprover && !isAssignee) throw new Error("ACCESS_DENIED")
            // Who it's for is a reassigner's alone: asked by anyone else, it's
            // refused, not left out of what's saved.
            if (assigneeIds && !isEditor) throw new Error("ACCESS_DENIED")

            // 2. Approving and rejecting are an approver's decision, and so is
            // changing one approved, which takes back the points it earned. An
            // assignee may move their own obligation along — in progress,
            // completed — but deciding whether it was done is not theirs: this
            // used to let an Employee approve their own.
            // Approved, waiting for its rating or rated, it stays an approver's (§7.6).
            const decided = current.status === 'APPROVED' || current.status === 'AWAITING_RATING' || (current.ratingDue && current.status === 'COMPLETED')
            if (status && (['APPROVED', 'REJECTED'].includes(status) || decided) && !isApprover) {
                throw new Error("ONLY_MANAGERS_DECIDE")
            }
            // The dedicated action applies the scoped grant, reason and audit.
            if (status === 'IN_PROGRESS' && canReopenStatus(current.status)) throw new Error("WORK_REVERT_ACTION_REQUIRED")
            // Waiting for its rating, only the rating completes it.
            if (status === 'COMPLETED' && current.status === 'AWAITING_RATING') throw new Error("OBLIGATION_AWAITING_RATING")
            // And it waits for one only by being approved, which makes it rated
            // work: sent as waiting, it would wait with no rating due, and,
            // rated, be sent back without its ratings taken back (review on PR 457).
            if (status === 'AWAITING_RATING' && current.status !== 'AWAITING_RATING') throw new Error("OBLIGATION_RATED_BY_APPROVING")

            // Anything else an assignee can't do — back to Pending, Archived —
            // is moving it along, as is moving along one somebody else holds.
            if (status && !['APPROVED', 'REJECTED'].includes(status) && !decided
                && !isMover && !(isAssignee && ASSIGNEE_STATUSES.includes(status))) {
                throw new Error("ONLY_MANAGERS_DECIDE")
            }

            // 3. Self-approval restriction
            // A company-wide approver may not decide their own obligation; a
            // team-scoped one (a Team Leader) decides their team's, their own among it.
            if (status && ['APPROVED', 'REJECTED'].includes(status) && canCompanyWide(session.user, "obligations.approve") && isAssignee) {
                throw new Error("SELF_APPROVAL_FORBIDDEN")
            }

            // Rejecting says why, for its people to do it again (§7.33, 33c-2):
            // before its deadline it goes back to In progress; past it, it
            // stays rejected, until extending a deadline gives it days (§7.34).
            const rejecting = status === 'REJECTED'
            const reason = rejecting ? rejectionReasonOf(input.rejectionReason) : null
            if (rejecting && !reason) throw new Error("REJECTION_REASON_NEEDED")
            // The date that counts: an extension gives it its days (34a-1).
            const now = new Date()
            const pastDue = rejecting && countingDeadline(current).getTime() <= now.getTime()
            // Past it, days to redo it send it back until then; none keeps it
            // rejected; anything else is refused before anything is written (§7.34, 34a-3).
            const redo = pastDue ? redoDaysOf(input.redoDays) : { days: null }
            if (!redo) throw new Error("EXTEND_DAYS_INVALID")
            const timeZone = current.company?.timezone || DEFAULT_TIME_ZONE
            const redoTo = redo.days ? extendedDeadline(current, redo.days, timeZone, now) : null
            const sentBack = rejecting && (!pastDue || redoTo !== null)

            // 4. Attachment logic
            let finalAttachments: any[] = []
            if (current.attachments) {
                try {
                    const parsed = JSON.parse(current.attachments)
                    finalAttachments = Array.isArray(parsed) ? parsed : [parsed]
                } catch { finalAttachments = [] }
            }
            const attachmentsBefore = [...finalAttachments]

            // Merge/Remove attachments
            if (input.attachments && Array.isArray(input.attachments)) {
                const removedItems = finalAttachments.filter(old => !input.attachments.some((req: any) => (req.url || req) === (old.url || old)))
                // Removing other people's attachments is for those who move
                // obligations along company-wide; anyone else only their own.
                if (removedItems.length > 0 && !canCompanyWide(session.user, "obligations.move")) {
                    if (removedItems.some(i => i.uploadedById !== userId)) throw new Error("UNAUTHORIZED_ATTACHMENT_REMOVAL")
                }
                checkAttachments(input.attachments, current.companyId, session.user.role === 'SUPER_ADMIN', attachmentsBefore)
                finalAttachments = input.attachments
            }
            if (newAttachments && Array.isArray(newAttachments)) {
                if (finalAttachments.length + newAttachments.length > 20) {
                    throw new Error("ATTACHMENT_LIMIT_EXCEEDED")
                }
                checkAttachments(newAttachments, current.companyId, session.user.role === 'SUPER_ADMIN')
                finalAttachments = [...finalAttachments, ...newAttachments]
            }

            // Approval makes the obligation eligible for rating. Optional
            // ratings let it complete at approval.
            const approving = status === 'APPROVED'
            const optionalCompletion = approving && !!current.company?.obligationRatingOptional
            const submitting = status === "PENDING_CONFIRMATION"
            if (submitting && assigneeIds) throw new Error("INVALID_STATUS")
            const handInNote = submitting && typeof input.handInNote === "string" ? input.handInNote.trim() : ""
            if (handInNote.length > TASK_NOTE_MAX) throw new Error("WORK_HAND_IN_NOTE_TOO_LONG")
            if (approving && ["PENDING", "IN_PROGRESS"].includes(current.status) && current.assignees.length > 0) {
                throw new Error("WORK_HAND_INS_PENDING")
            }
            const currentAssigneeIds = current.assignees.map(person => person.id)
            const handIn = submitting ? recordAssigneeHandIn(
                current.assigneeHandIns, requiredAssigneeIds(current.assignees), userId, now, {
                    late: now.getTime() > current.deadline.getTime(), note: handInNote, assigneeName: userName,
                },
            ) : null
            if (submitting && !isAssignee) throw new Error("ACCESS_DENIED")
            if (submitting && (current.status === "PENDING_CONFIRMATION" || !handIn)) {
                throw new Error("WORK_HAND_IN_ALREADY_RECORDED")
            }
            let newStatus = approving ? (optionalCompletion ? 'COMPLETED' : 'AWAITING_RATING') : sentBack || (submitting && !handIn?.complete) ? 'IN_PROGRESS' : status
            const newRatingDue = approving ? true
                : status && !['AWAITING_RATING', 'COMPLETED', 'ARCHIVED'].includes(status) ? false
                : current.ratingDue
            // A new approval clears prior ratings in either mode. Repeating
            // an approval already awaiting a required rating keeps its reminder.
            const reapproving = approving && (optionalCompletion || current.status !== 'AWAITING_RATING')
            if (current.ratingDue && newStatus && (newRatingDue === false || reapproving)) {
                await RatingService.takeBack(tx, 'OBLIGATION', id)
            }
            const updateData: any = {
                attachments: JSON.stringify(finalAttachments),
                ...(handIn && { assigneeHandIns: handIn.history }),
                ...(rejecting && { assigneeHandIns: requestAssigneeHandIns(current.assigneeHandIns, currentAssigneeIds) }),
                ...(newStatus && { status: newStatus, ratingDue: newRatingDue }),
                ...((approving || newRatingDue === false) && { completedUnratedAt: optionalCompletion ? now : null }),
                ...(['APPROVED', 'REJECTED', 'COMPLETED'].includes(status) && { lastStatusUpdateBy: decidedBySaved(session.user) }),
                // Why, when and by whom it was rejected; approved, that goes.
                ...(rejecting && { rejectionReason: reason, rejectedAt: new Date(), rejectedById: userRole === 'SUPER_ADMIN' ? null : userId }),
                ...(status === 'APPROVED' && { rejectionReason: null, rejectedAt: null, rejectedById: null }),
                // Sent back with days to redo it: its deadline extended to then (34a-3).
                ...(redoTo && { extendedTo: redoTo }),
                // Handed in: when, each time, for Handed in late (34a-3).
                ...(newStatus === 'PENDING_CONFIRMATION' && current.status !== 'PENDING_CONFIRMATION' && { handedInAt: now }),
            }

            // Reassignment
            if (assigneeIds) {
                // Reassignment is the same decision as assignment, so it is
                // the same rule — handing work to another team, or another
                // company, is not made safe by the obligation already
                // existing. Validated inside the transaction it writes to.
                // Someone deleted who is already on it stays (PR 371), and so
                // does an owner; nobody new is one, held so none is marked
                // one meanwhile (§7.3, step 3b2, PR 428).
                if ((await holdAssignees(tx, assigneeIds.filter((uid: string) => !current.assignees.some(a => a.id === uid)))).size > 0) throw new Error("ASSIGNEE_IS_OWNER")
                const verdict = await checkAssignees(assigneeIds, session, "obligations.edit", { client: tx as any, kept: current.assignees.map(a => a.id) })
                if (!verdict.ok) throw new Error(REASSIGN_CODES[verdict.reason])
                updateData.assignees = { set: assigneeIds.map((uid: string) => ({ id: uid })) }
                if (!status || status === "IN_PROGRESS") {
                    const stillAssigned = new Set(requiredAssigneeIds(current.assignees))
                    const required: string[] = assigneeIds.filter((id: string) => !currentAssigneeIds.includes(id) || stillAssigned.has(id))
                    const handIns = reassignedHandIns(current.assigneeHandIns, currentAssigneeIds, required, current.status, now)
                    if (handIns) {
                        Object.assign(updateData, handIns)
                        newStatus = handIns.status
                    }
                }
            }

            const updated = await tx.obligation.update({
                where: { id },
                data: updateData,
                // select, not `assignees: true` — the latter pulls every User
                // column, password hash and mfaSecret included, straight into
                // this function's return value, which the API route sends to
                // the client as-is. Only `.id` is ever read from this (the
                // point-delta loop and the notification list below).
                include: { assignees: { select: { id: true, teamLeaderId: true } } }
            })

            // 5. Point Delta Logic: only the old way's typed points move with its
            // status. Rated work's come from its ratings (§7.6).
            const oldHasPoints = holdsTypedPoints(current.status, current.ratingDue)
            const newHasPoints = newStatus ? holdsTypedPoints(newStatus, newRatingDue) : oldHasPoints

            if (!oldHasPoints && newHasPoints) {
                for (const a of updated.assignees) {
                    await tx.user.update({ where: { id: a.id }, data: { totalDifficultyPoints: { increment: updated.difficulty } } })
                }
            } else if (oldHasPoints && !newHasPoints) {
                for (const a of updated.assignees) {
                    await tx.user.update({ where: { id: a.id }, data: { totalDifficultyPoints: { decrement: updated.difficulty } } })
                }
            }

            // 6. Notifications (Centralized)
            if (optionalCompletion) await tellCompletedUnrated(tx, 'OBLIGATION', [updated])
            else if (['APPROVED', 'REJECTED'].includes(status)) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notifyMany(
                    updated.assignees.map((a: any) => a.id),
                    status === 'APPROVED' ? 'OBLIGATION_APPROVED' : 'OBLIGATION_REJECTED',
                    status === 'APPROVED'
                        ? { key: 'notice_obligation_approved', params: { title: updated.title } }
                        // With the reason: sent back to be done again, by when once given days, or rejected past its deadline.
                        : redoTo
                            ? { key: 'notice_obligation_sent_back_by' as never, params: { title: updated.title, reason: reason ?? '', date: { date: `${calendarDateStr(redoTo, timeZone)}T00:00:00.000Z` } } }
                            : { key: sentBack ? 'notice_obligation_sent_back' : 'notice_obligation_rejected_why', params: { title: updated.title, reason: reason ?? '' } },
                    id,
                    tx
                )
            }
            // Waiting for its rating: whoever may rate it is told (work-notices.ts).
            if (newStatus === 'AWAITING_RATING' && current.status !== 'AWAITING_RATING') {
                const { tellRatersWaiting } = await import("./work-notices")
                await tellRatersWaiting(tx, 'OBLIGATION', { id, title: updated.title, companyId: updated.companyId, assignees: updated.assignees }, userId)
            }
            // Reassigned: whoever's added is told it's theirs, whoever's taken
            // off that it isn't; handed in, whoever may approve it (§7.33, 33a).
            if (updateData.assignees) {
                const before = current.assignees.map(a => a.id)
                const after: string[] = assigneeIds
                await tell(tx, after.filter(uid => !before.includes(uid)), userId, 'OBLIGATION_ASSIGNED', 'notice_obligation_given', { title: updated.title }, id)
                await tell(tx, before.filter(uid => !after.includes(uid)), userId, 'OBLIGATION_REMOVED', 'notice_obligation_removed', { title: updated.title }, id)
            }
            if (newStatus === 'PENDING_CONFIRMATION' && current.status !== 'PENDING_CONFIRMATION' && updated.companyId) {
                const approvers = await approversOf(tx, updated.companyId, Array.isArray(updated.assignees) ? updated.assignees : [])
                if (submitting) {
                    await tell(tx, approvers, userId, 'OBLIGATION_HANDED_IN', 'notice_obligation_handed_in', { name: sessionParam(session.user), title: updated.title }, id)
                } else {
                    await tell(tx, approvers, "", 'OBLIGATION_HANDED_IN', 'notice_obligation_all_handed_in', { title: updated.title }, id)
                }
            }

            // 7. Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('UPDATE_OBLIGATION', 'OBLIGATION', id, {
                tx,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                // What changed, not the request as sent (§7.33, 33c-4).
                details: obligationChanges(
                    { status: current.status, assigneeIds: current.assignees.map(a => a.id), attachments: attachmentsBefore },
                    // As saved: the status it was given, and who it's for once reassigned.
                    { status: newStatus ?? current.status, assigneeIds: assigneeIds ?? current.assignees.map(a => a.id), attachments: finalAttachments },
                    reason,
                )
            })
            // Its days to redo it are an extension, kept as one, which the history reads (34a-3).
            if (redoTo) {
                await AuditLogService.log('EXTEND_OBLIGATION', 'OBLIGATION', id, {
                    tx,
                    userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                    superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                    details: { days: redo.days, from: countingDeadline(current).toISOString(), to: redoTo.toISOString(), onRejecting: true },
                })
            }

            return updated
        })
    }

    static async delete(id: string, session: any) {
        if (!can(session.user, "obligations.delete")) throw new Error("ACCESS_DENIED")
        for (let attempt = 1; ; attempt++) {
            try {
                return await ObligationService.deleteHeld(id, session)
            } catch (error) {
                if (!(error instanceof SeriesMoved) || attempt >= 5) throw error
            }
        }
    }

    private static async deleteHeld(id: string, session: any) {
        const userId = session.user.id
        const userRole = session.user.role

        return await prisma.$transaction(async (tx) => {
            // The one it was made from first, the older before the newer, then it, then
            // the one made from it: held until it's gone, so its entry keeps it as it
            // was last saved, and an edit of either other isn't passed over below.
            const before = (await tx.obligation.findUnique({ where: { id }, select: { repeatOfId: true } }))?.repeatOfId ?? null
            if (before) await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${before} FOR UPDATE`
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE "repeatOfId" = ${id} FOR UPDATE`
            const obligation = await tx.obligation.findUnique({
                where: { id },
                select: { status: true, difficulty: true, ratingDue: true, assignees: { select: { id: true, teamLeaderId: true } }, attachments: true, companyId: true, title: true, description: true, deadline: true, extendedTo: true, recurrence: true, clientId: true, repeatStoppedAt: true, repeatOf: { select: { id: true, updatedAt: true } }, repeatedAs: { select: { id: true, updatedAt: true } } }
            })

            if (!obligation) throw new Error("OBLIGATION_NOT_FOUND")
            // The one before it was deleted while this waited, which linked it to an
            // older one, or none: from the start, with that one held (Codex on #687).
            if ((obligation.repeatOf?.id ?? null) !== before) throw new SeriesMoved()

            // Security: Company Isolation
            if (userRole !== 'SUPER_ADMIN') {
                if (obligation.companyId !== (session.user as any).companyId) {
                    throw new Error("ACCESS_DENIED")
                }
            }

            // Deleting held for a team deletes the team's obligations only.
            if (scopesToTeam(session.user, "obligations.delete") && !isTeamWork(obligation.assignees, userId)) throw new Error("ACCESS_DENIED")

            // Self-delete rule
            const isSelfAssigned = obligation.assignees.some((a: any) => a.id === userId)
            if (canCompanyWide(session.user, "obligations.delete") && isSelfAssigned) throw new Error("ADMIN_CANNOT_DELETE_SELF_OBLIGATION")

            // Point deduction: its typed points by the old way, its ratings' for rated work (§7.6).
            if (obligation.ratingDue) await RatingService.takeBack(tx, 'OBLIGATION', id)
            if (holdsTypedPoints(obligation.status, obligation.ratingDue)) {
                for (const a of obligation.assignees) {
                    await tx.user.update({
                        where: { id: a.id },
                        data: { totalDifficultyPoints: { decrement: obligation.difficulty } }
                    })
                }
            }

            // Storage Cleanup
            if (obligation.attachments) {
                try {
                    const attachments = JSON.parse(obligation.attachments)
                    if (Array.isArray(attachments)) {
                        const filePaths = attachments
                            .map((a: any) => a.url?.split('/app-assets/')?.[1])
                            .filter(path => !!path)
                        if (filePaths.length > 0) {
                            await supabase.storage.from('app-assets').remove(filePaths)
                        }
                    }
                } catch (e) {
                    console.error("Failed to cleanup obligation attachments:", e)
                }
            }

            await tx.obligation.delete({ where: { id } })
            // The one before it in its series takes its place (§7.86): linked to the
            // next, so the overnight run doesn't make this one again in the middle,
            // and stopped when this one was, so a stopped series never starts again.
            // Neither was changed by anyone, so its place in a list by its last change stays.
            const { repeatOf, repeatedAs } = obligation
            if (repeatOf && repeatedAs) await tx.obligation.update({ where: { id: repeatedAs.id }, data: { repeatOfId: repeatOf.id, updatedAt: repeatedAs.updatedAt } })
            else if (repeatOf && obligation.repeatStoppedAt) await tx.obligation.update({ where: { id: repeatOf.id }, data: { repeatStoppedAt: obligation.repeatStoppedAt, updatedAt: repeatOf.updatedAt } })
            // Its people are told, with nothing to open (§7.33, 33a).
            await tell(tx, obligation.assignees.map(a => a.id), userId, 'OBLIGATION_DELETED', 'notice_obligation_deleted', { title: obligation.title }, null)

            // 5. Audit Log (Centralized)
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('DELETE_OBLIGATION', 'OBLIGATION', id, {
                tx,
                companyId: obligation.companyId,
                userId: userRole !== 'SUPER_ADMIN' ? userId : null,
                superAdminId: userRole === 'SUPER_ADMIN' ? userId : null,
                // What it was: nothing else keeps it.
                ...changesOf({
                    title: obligation.title, description: obligation.description, status: obligation.status, deadline: obligation.deadline, extendedTo: obligation.extendedTo,
                    recurrence: obligation.recurrence, difficulty: obligation.difficulty, clientId: obligation.clientId, assigneeIds: obligation.assignees.map(a => a.id),
                }, null),
            })

            return { id }
        })
    }

    /**
     * Reverts an obligation to IN_PROGRESS.
     */
    static async revert(id: string, session: any, input: ReopenInput) {
        const actor = session.user
        const superAdmin = actor.role === 'SUPER_ADMIN'

        return await prisma.$transaction(async tx => {
            // Check payment, permissions, status and ratings on the same
            // version that will move back. Payment and rating take this lock.
            await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
            const work = await tx.obligation.findUnique({
                where: { id },
                include: { company: { select: { timezone: true } }, assignees: { select: { id: true, teamLeaderId: true, status: true } } },
            })
            if (!work) throw new Error(superAdmin ? "OBLIGATION_NOT_FOUND" : "WORK_REVERT_NOT_ALLOWED")
            if (!mayReopen((permission, target) => can(actor, permission, target), "obligations.revert", work)) {
                throw new Error("WORK_REVERT_NOT_ALLOWED")
            }
            if (!canReturnWork(work)) throw new Error("WORK_REVERT_STATUS")
            const { reason, days, selected } = readReopenDetails(input, work)
            const assignees = work.assignees.map(a => a.id)
            const pointsDeducted = holdsTypedPoints(work.status, work.ratingDue) ? work.difficulty : 0
            if (work.ratingDue) await RatingService.takeBack(tx, "OBLIGATION", id)
            if (pointsDeducted > 0) {
                await tx.user.updateMany({
                    where: { id: { in: assignees } },
                    data: { totalDifficultyPoints: { decrement: pointsDeducted } },
                })
            }

            const updated = await tx.obligation.update({
                where: { id },
                data: {
                    status: 'IN_PROGRESS',
                    assigneeHandIns: reopenAssigneeHandIns(work.assigneeHandIns, assignees, selected, work.status === "IN_PROGRESS", { at: new Date(), reason }),
                    ratingDue: false,
                    completedUnratedAt: null,
                    lastStatusUpdateBy: decidedBySaved(actor),
                },
            })
            const extendedTo = days === null ? null : await extendLocked(tx, { ...work, status: updated.status }, {
                days, reason, actorId: actor.id, superAdmin, quiet: selected,
            })

            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(selected, 'OBLIGATION_REVERTED',
                reopenedWorkNotice(work, reason, extendedTo, work.company?.timezone || DEFAULT_TIME_ZONE), id, tx)

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log('REVERT_OBLIGATION', 'OBLIGATION', id, {
                tx,
                superAdminId: superAdmin ? actor.id : null,
                userId: superAdmin ? null : actor.id,
                details: {
                    oldStatus: work.status, newStatus: updated.status, pointsDeducted, reason, assigneeIds: selected,
                    ...(work.status === "PENDING_CONFIRMATION" && work.handedInAt && { handedInAt: work.handedInAt.toISOString() }),
                    ...(extendedTo && { from: countingDeadline(work).toISOString(), to: extendedTo.toISOString() }),
                },
            })

            return extendedTo === null ? updated : await tx.obligation.findUniqueOrThrow({ where: { id } })
        })
    }

    /**
     * Processes recurrent obligations and creates the next instance if due.
     * This is intended to be called by a cron job.
     */
    static async processRecurrentObligations() {
        // Every repeating one past its deadline whose next isn't made yet (§7.33, 33a).
        const dueBy = new Date()
        const checkPayloads = await stillToRecur(prisma, {}, dueBy)

        const creationResults = []

        for (const { obl: { id: originalId } } of checkPayloads) {
            // Never for an owner, held so none is marked one meanwhile
            // (LATER_CHANGES_PLAN.md §7.3, step 3b2, PR 428): the others on
            // it get it, and with only owners on it, none is made.
            const made = await prisma.$transaction(async (tx) => {
                // Wait for edits while allowing the owner workflow to link a repeat
                // through the foreign key even while it holds the assignee locks.
                await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${originalId} FOR NO KEY UPDATE`
                const [current] = await stillToRecur(tx, { id: originalId }, dueBy)
                if (!current) return null
                const { obl } = current
                const owners = await holdAssignees(tx, obl.assignees.map(a => a.id))
                const people = obl.assignees.map(a => a.id).filter(id => !owners.has(id))
                if (people.length === 0 && owners.size > 0) return null
                // A series behind catches up in this run (LATER_CHANGES_PLAN.md
                // §7.39): each missed one made from the one before it, until the
                // newest is still ahead, at most CATCH_UP a run.
                let next: NextRepeat | null = current.next
                let id = await makeRepeat(tx, obl, next, people)
                const now = Date.now()
                for (let count = 1; count < CATCH_UP && next.deadline.getTime() <= now; count++) {
                    next = nextRepeat({ ...next, recurrence: obl.recurrence })
                    if (!next) break
                    id = await makeRepeat(tx, { ...obl, id }, next, people)
                }
                return { id, people, title: obl.title }
            }).catch((error: { code?: string }) => {
                // Made meanwhile by another run: its link is unique.
                if (error?.code === 'P2002') return null
                throw error
            })
            if (!made) continue

            // Create notifications
            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(
                made.people,
                'OBLIGATION_ASSIGNED',
                { key: 'notice_obligation_given', params: { title: made.title } },
                made.id
            )

            creationResults.push({ originalId, nextId: made.id })
        }

        return creationResults
    }

    /**
     * The reminder (LATER_CHANGES_PLAN.md §7.34, 34c): each obligation Pending
     * or In progress, not yet reminded, whose date that counts (its extension
     * once it has one) is after now and no more than a day away. Each is
     * read again under its lock, as editing it takes it, and marked reminded
     * by one guarded write, so two runs at once tell its people once, and
     * one reassigned or extended meanwhile is as it now is; then they're told
     * "{title} is due {date}.", the date as its company's calendar reads it.
     * How many were reminded.
     */
    static async remindDue(now: Date = new Date()): Promise<number> {
        const until = new Date(now.getTime() + REMIND_AHEAD_MS)
        const due = await prisma.obligation.findMany({
            where: {
                status: { in: ['PENDING', 'IN_PROGRESS'] },
                remindedAt: null,
                OR: [
                    { extendedTo: null, deadline: { gt: now, lte: until } },
                    { extendedTo: { gt: now, lte: until } },
                ],
            },
            select: { id: true },
        })
        let reminded = 0
        for (const { id } of due) {
            const sent = await prisma.$transaction(async (tx) => {
                // Under its lock, as editing it is, and read again: reassigned,
                // extended, handed in or reminded meanwhile, it's as it now is
                // (review on PR 482).
                await tx.$queryRaw`SELECT id FROM "Obligation" WHERE id = ${id} FOR UPDATE`
                const obl = await tx.obligation.findUnique({
                    where: { id },
                    select: {
                        id: true, title: true, status: true, remindedAt: true, deadline: true, extendedTo: true,
                        company: { select: { timezone: true } },
                        assignees: { select: { id: true } },
                    },
                })
                if (!obl || obl.remindedAt || !['PENDING', 'IN_PROGRESS'].includes(obl.status)) return false
                const at = countingDeadline(obl).getTime()
                if (at <= now.getTime() || at > until.getTime()) return false
                // Held by the lock; the guard stays, for anything that writes without taking it.
                const taken = await tx.obligation.updateMany({
                    where: { id, remindedAt: null, status: { in: ['PENDING', 'IN_PROGRESS'] } },
                    data: { remindedAt: now },
                })
                if (taken.count === 0) return false
                const people = obl.assignees.map(a => a.id)
                if (people.length > 0) {
                    const timeZone = obl.company?.timezone || DEFAULT_TIME_ZONE
                    const { NotificationService } = await import("./notification.service")
                    await NotificationService.notifyMany(people, 'OBLIGATION_DUE',
                        { key: 'notice_obligation_due' as never, params: { title: obl.title, date: { date: `${calendarDateStr(countingDeadline(obl), timeZone)}T00:00:00.000Z` } } },
                        obl.id, tx)
                }
                return true
            })
            if (sent) reminded++
        }
        return reminded
    }

    /**
     * How many wait for this person's approval, as Home's Obligation approvals
     * counts them (§7.33, 33a): for the company, its handed-in ones but their
     * own, which they may not decide; for a team, the team's, as the team's tab
     * lists them. None without Approve obligations or a company. `self` is them
     * as they are, where `user` is counted for their team alone (§7.74): who
     * may not decide their own still may not.
     */
    static async waitingForApproval(user: { id: string; companyId?: string | null; role?: string; grants?: string }, self = user): Promise<number> {
        const where = this.forApproval(user, self)
        return where ? prisma.obligation.count({ where }) : 0
    }

    /** Which those are; null for someone who approves none. */
    private static forApproval(user: { id: string; companyId?: string | null; role?: string; grants?: string }, self: typeof user): Prisma.ObligationWhereInput | null {
        const waiting = obligationsToApprove(user as never, self as never)
        return waiting && user.companyId ? { companyId: user.companyId, ...waiting } : null
    }

    /** When the one that has waited longest for them was handed in (§7.73); null where one of them has no such date. */
    static async longestForApproval(user: { id: string; companyId?: string | null; role?: string; grants?: string }, self = user): Promise<Date | null> {
        const where = this.forApproval(user, self)
        if (!where) return null
        const { _count, _min } = await prisma.obligation.aggregate({ where, _count: { _all: true, handedInAt: true }, _min: { handedInAt: true } })
        return _count.handedInAt === _count._all ? _min.handedInAt : null
    }
}
