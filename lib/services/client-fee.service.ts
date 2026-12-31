import type { ClientFeeSchedule, Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { clientParam } from "@/lib/notice-names"
import type { Actor } from "@/lib/permissions/can"
import { calendarDateStr, offsetMsIn } from "@/lib/time"
import { amountOf, purposeOf } from "@/lib/expenses"
import {
    clientFeeStatus, dueAfter, dueFrom, feeDayOf, feeFrequencyOf, mayApproveClientFees, mayKeepClientFees, onDay, startMonthOf,
    type ClientFeeList, type FeeFrequency,
} from "@/lib/client-fees"
import { AuditLogService } from "./audit-log.service"
import { filterTimeZone } from "./filter-zone"
import { ListService } from "./list.service"
import { NotificationService } from "./notification.service"
import { lockExpenseClient } from "./client-expense.service"
import { ofSeenClients, seenClients, seesClient } from "./client-visibility"
import { mayDeleteWaitingCosts } from "@/lib/waiting-costs"

/**
 * Recurring client fees (LATER_CHANGES_PLAN.md §7.61). A schedule is approved
 * once, as it's made, by whoever holds Approve recurring fees (at once, when
 * they make it themselves); after that each addition is a client expense row
 * added by itself on its day, already posted: no expense, the fee charged.
 * Each month is added once, by the row's unique (feeScheduleId, spentOn).
 */

type Viewer = Actor & { id: string }
type Tx = Prisma.TransactionClient
export type FeeDraft = {
    clientId?: unknown; amount?: unknown; purpose?: unknown; nameEntryId?: unknown
    everyMonths?: unknown; dayOfMonth?: unknown; start?: unknown; seenAt?: unknown
}

const auditIds = (actor: Viewer) => actor.role === "SUPER_ADMIN" ? { superAdminId: actor.id } : { userId: actor.id }
const personId = (actor: Viewer) => actor.role === "SUPER_ADMIN" ? null : actor.id
const ownsCompany = (actor: Viewer, companyId: string) => actor.role === "SUPER_ADMIN" || actor.companyId === companyId
const asDay = (day: string) => new Date(`${day}T00:00:00Z`)
const dayOf = (date: Date) => date.toISOString().slice(0, 10)
/** A schedule never adds more than two years at once, whatever was missed. */
const MOST_AT_ONCE = 24

/** Noon of a day in the company's zone, so an addition made late still sits on its own day in statements. */
function onItsDay(day: string, zone: string) {
    const [year, month, date] = day.split("-").map(Number)
    const guess = Date.UTC(year, month - 1, date, 12)
    return new Date(guess - offsetMsIn(new Date(guess), zone))
}

async function todayFor(companyId: string, db: Tx | typeof prisma = prisma) {
    return calendarDateStr(new Date(), await filterTimeZone(companyId, db))
}

function feeAmountOf(raw: unknown) {
    const parsed = amountOf(raw)
    if ("error" in parsed) throw new Error(parsed.error)
    return parsed.amount.toFixed(2)
}

/** The cost's name, from the company's list where it's on it, as a client expense's is. */
async function nameOf(db: Tx | typeof prisma, draft: FeeDraft, companyId: string, current?: string | null) {
    let purpose = purposeOf(draft.purpose)
    if (!purpose) throw new Error("EXPENSE_PURPOSE_INVALID")
    const company = await db.company.findUnique({ where: { id: companyId }, select: { costNamesFromListOnly: true } })
    if (!company) throw new Error("CLIENT_NOT_FOUND")
    const at = { companyId, kind: "COST_NAME" as const }
    let nameEntryId = await ListService.picked(db, draft.nameEntryId, purpose, { ...at, current })
    if (!nameEntryId) {
        const named = await ListService.named(db, purpose, at)
        if (named) {
            nameEntryId = named.id
            purpose = named.name
        } else if (company.costNamesFromListOnly) {
            throw new Error("COST_NAME_NOT_ON_LIST")
        }
    }
    return { purpose, nameEntryId }
}

type Schedule = ClientFeeSchedule

/**
 * Adds every addition due by `today`, each on its own day, and moves the
 * schedule on: after it's made or approved, when it's resumed or changed, and
 * every night. Only for an approved schedule, neither paused nor stopped, of a
 * client not archived; the caller holds the client's row.
 */
export async function postDue(tx: Tx, schedule: Schedule, today: string, actor?: Viewer) {
    if (!schedule.approvedAt || schedule.rejectedAt || schedule.pausedAt || schedule.stoppedAt) return 0
    let next = schedule.nextDueOn ? dayOf(schedule.nextDueOn) : null
    let added = 0
    let zone: string | null = null
    for (let i = 0; next && next <= today && i < MOST_AT_ONCE; i++) {
        const day = next
        const taken = await tx.clientExpense.findUnique({ where: { feeScheduleId_spentOn: { feeScheduleId: schedule.id, spentOn: asDay(day) } }, select: { id: true } })
        if (!taken) {
            // Statements go by the approval time, so one added late is approved as of its own day.
            if (day < today && !zone) zone = await filterTimeZone(schedule.companyId, tx)
            const approvedAt = day < today ? onItsDay(day, zone!) : new Date()
            const row = await tx.clientExpense.create({ data: {
                companyId: schedule.companyId, clientId: schedule.clientId, recordedById: null,
                amount: "0.00", fee: schedule.amount.toFixed(2), spentOn: asDay(day),
                purpose: schedule.purpose, nameEntryId: schedule.nameEntryId,
                approvedAt, feeScheduleId: schedule.id,
            }, select: { id: true } })
            await AuditLogService.log("POST_CLIENT_FEE", "CLIENT_FEE", schedule.id, {
                tx, ...(actor ? auditIds(actor) : {}),
                details: { companyId: schedule.companyId, clientId: schedule.clientId, expenseId: row.id, fee: schedule.amount.toFixed(2), spentOn: day },
            })
            added++
        }
        next = dueAfter(day, schedule.everyMonths, schedule.dayOfMonth)
    }
    await tx.clientFeeSchedule.update({ where: { id: schedule.id }, data: { nextDueOn: next ? asDay(next) : null } })
    return added
}

/** Holds the client and the schedule, and checks nobody changed it since it was shown. */
async function held(tx: Tx, id: string, companyId: string, clientId: string, seenAt?: unknown) {
    const client = await lockExpenseClient(tx, clientId)
    if (!client || client.companyId !== companyId) throw new Error("CLIENT_NOT_FOUND")
    const schedule = await tx.clientFeeSchedule.findUnique({ where: { id } })
    if (!schedule || schedule.clientId !== clientId) throw new Error("CLIENT_FEE_CHANGED")
    if (seenAt !== undefined && seenAt !== schedule.updatedAt.toISOString()) throw new Error("CLIENT_FEE_CHANGED")
    return { client, schedule }
}

export async function createClientFee(actor: Viewer, draft: FeeDraft) {
    if (!mayKeepClientFees(actor)) throw new Error("CLIENT_FEE_FORBIDDEN")
    const clientId = typeof draft.clientId === "string" ? draft.clientId : ""
    const found = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { companyId: true, archivedAt: true } }) : null
    if (!found || found.archivedAt || !ownsCompany(actor, found.companyId) || !await seesClient(actor, { clientId, companyId: found.companyId })) throw new Error("CLIENT_NOT_FOUND")
    const amount = feeAmountOf(draft.amount)
    const everyMonths = feeFrequencyOf(draft.everyMonths)
    const dayOfMonth = feeDayOf(draft.dayOfMonth)
    if (everyMonths === null) throw new Error("CLIENT_FEE_FREQUENCY_INVALID")
    if (dayOfMonth === null) throw new Error("CLIENT_FEE_DAY_INVALID")
    if (draft.start !== "current" && draft.start !== "next") throw new Error("CLIENT_FEE_START_INVALID")
    const name = await nameOf(prisma, draft, found.companyId)
    const approves = mayApproveClientFees(actor)
    return prisma.$transaction(async tx => {
        const client = await lockExpenseClient(tx, clientId)
        if (!client || client.archivedAt || client.companyId !== found.companyId) throw new Error("CLIENT_NOT_FOUND")
        const today = await todayFor(client.companyId, tx)
        const startMonth = startMonthOf(today, draft.start as "current" | "next")
        const schedule = await tx.clientFeeSchedule.create({ data: {
            companyId: client.companyId, clientId, ...name, amount, everyMonths, dayOfMonth,
            startMonth: asDay(startMonth), nextDueOn: asDay(onDay(startMonth, dayOfMonth)),
            createdById: personId(actor),
            ...(approves ? { approvedAt: new Date(), approvedById: personId(actor) } : {}),
        } })
        await AuditLogService.log("CREATE_CLIENT_FEE", "CLIENT_FEE", schedule.id, {
            tx, ...auditIds(actor), details: { companyId: client.companyId, clientId, amount, purpose: name.purpose, everyMonths, dayOfMonth, startMonth },
        })
        // Its first addition at once, dated its day, where that day has come (the owner, 17 December).
        const added = await postDue(tx, schedule, today, actor)
        return { id: schedule.id, approved: approves, added }
    })
}

export type FeeCommand = "edit" | "approve" | "reject" | "pause" | "resume"

export async function changeClientFee(actor: Viewer, id: string, command: FeeCommand, draft: FeeDraft) {
    const lookup = await prisma.clientFeeSchedule.findUnique({ where: { id }, select: { companyId: true, clientId: true, nameEntryId: true } })
    // A client's they don't see is as if it weren't there (client-visibility.ts).
    if (!lookup || !ownsCompany(actor, lookup.companyId) || !await seesClient(actor, lookup)) throw new Error("CLIENT_FEE_NOT_FOUND")
    const approves = mayApproveClientFees(actor)
    if (command === "approve" || command === "reject" ? !approves : !mayKeepClientFees(actor)) throw new Error("CLIENT_FEE_FORBIDDEN")
    const amount = command === "edit" ? feeAmountOf(draft.amount) : null
    const dayOfMonth = command === "edit" ? feeDayOf(draft.dayOfMonth) : null
    if (command === "edit" && dayOfMonth === null) throw new Error("CLIENT_FEE_DAY_INVALID")
    const name = command === "edit" ? await nameOf(prisma, draft, lookup.companyId, lookup.nameEntryId) : null

    return prisma.$transaction(async tx => {
        const { client, schedule } = await held(tx, id, lookup.companyId, lookup.clientId, draft.seenAt)
        const status = clientFeeStatus(schedule)
        const today = await todayFor(schedule.companyId, tx)
        const audit = (action: string, details: Record<string, string | number | null>) => AuditLogService.log(action, "CLIENT_FEE", id, {
            tx, ...auditIds(actor), details: { companyId: schedule.companyId, clientId: schedule.clientId, ...details },
        })
        // Changed by someone who can't approve it, it waits for approval again (§7.61).
        const backToApproval = approves ? {} : { approvedAt: null, approvedById: null, rejectedAt: null }

        if (command === "approve" || command === "reject") {
            if (status !== "pending") throw new Error("CLIENT_FEE_CHANGED")
            if (command === "reject") {
                await tx.clientFeeSchedule.update({ where: { id }, data: { rejectedAt: new Date() } })
                await audit("REJECT_CLIENT_FEE", { amount: schedule.amount.toFixed(2) })
                return { id }
            }
            if (client.archivedAt) throw new Error("CLIENT_NOT_FOUND")
            const approved = await tx.clientFeeSchedule.update({ where: { id }, data: { approvedAt: new Date(), approvedById: personId(actor) } })
            await audit("APPROVE_CLIENT_FEE", { amount: schedule.amount.toFixed(2) })
            await postDue(tx, approved, today, actor)
            return { id }
        }
        if (status === "stopped" || status === "done" || client.archivedAt) throw new Error("CLIENT_FEE_LOCKED")
        // What fell due before it's paused or changed goes in first, on the terms it fell due under.
        let current = schedule
        if (status === "active") {
            await postDue(tx, schedule, today, actor)
            current = await tx.clientFeeSchedule.findUniqueOrThrow({ where: { id } })
        }

        if (command === "pause") {
            if (status === "paused") return { id }
            await tx.clientFeeSchedule.update({ where: { id }, data: { pausedAt: new Date() } })
            await audit("PAUSE_CLIENT_FEE", {})
            return { id }
        }
        if (command === "resume") {
            if (!schedule.pausedAt) return { id }
            // From the next addition on, none of those it missed while paused (the owner, 17 December).
            const next = schedule.nextDueOn ? dueFrom(dayOf(schedule.nextDueOn), today, schedule.everyMonths, schedule.dayOfMonth) : null
            const resumed = await tx.clientFeeSchedule.update({ where: { id }, data: { pausedAt: null, nextDueOn: next ? asDay(next) : null, ...backToApproval } })
            await audit("RESUME_CLIENT_FEE", { nextDueOn: next })
            await postDue(tx, resumed, today, actor)
            return { id }
        }

        // Edited: for the additions to come only; those added are corrected as any posted row is.
        const next = current.nextDueOn ? onDay(dayOf(current.nextDueOn), dayOfMonth!) : null
        const changed = await tx.clientFeeSchedule.update({ where: { id }, data: {
            amount: amount!, ...name!, dayOfMonth: dayOfMonth!, nextDueOn: next ? asDay(next) : null, ...backToApproval,
        } })
        await audit("UPDATE_CLIENT_FEE", {
            previousAmount: schedule.amount.toFixed(2), amount: amount!, purpose: name!.purpose,
            previousDayOfMonth: schedule.dayOfMonth, dayOfMonth: dayOfMonth!,
        })
        await postDue(tx, changed, today, actor)
        return { id }
    })
}

/**
 * Deletes one before it's approved and before it adds anything
 * (LATER_CHANGES_PLAN.md §7.66), by whoever may delete others' before
 * approval, the Super Admin among them. One changed after it had added some
 * waits for approval again, and stays: what it added came from it.
 */
export async function deleteClientFee(actor: Viewer, id: string, seenAt: unknown) {
    const lookup = await prisma.clientFeeSchedule.findUnique({ where: { id }, select: { companyId: true, clientId: true } })
    // A client's they don't see is as if it weren't there (client-visibility.ts).
    if (!lookup || !ownsCompany(actor, lookup.companyId) || !await seesClient(actor, lookup)) throw new Error("CLIENT_FEE_NOT_FOUND")
    if (!mayDeleteWaitingCosts(actor)) throw new Error("CLIENT_FEE_FORBIDDEN")
    return prisma.$transaction(async tx => {
        const { schedule } = await held(tx, id, lookup.companyId, lookup.clientId, seenAt ?? null)
        if (clientFeeStatus(schedule) !== "pending") throw new Error("CLIENT_FEE_CHANGED")
        if (await tx.clientExpense.count({ where: { feeScheduleId: id } })) throw new Error("CLIENT_FEE_POSTED")
        await tx.clientFeeSchedule.delete({ where: { id } })
        await AuditLogService.log("DELETE_CLIENT_FEE", "CLIENT_FEE", id, {
            tx, ...auditIds(actor), details: {
                companyId: schedule.companyId, clientId: schedule.clientId, createdById: schedule.createdById,
                amount: schedule.amount.toFixed(2), purpose: schedule.purpose, everyMonths: schedule.everyMonths,
                dayOfMonth: schedule.dayOfMonth, startMonth: dayOf(schedule.startMonth),
            },
        })
        return { id }
    })
}

export async function listClientFees(actor: Viewer, companyId: string): Promise<ClientFeeList> {
    // Whoever only deletes others' before approval sees those pending, to delete, and nothing else of it (§7.66).
    const keeps = mayKeepClientFees(actor)
    const deletes = mayDeleteWaitingCosts(actor)
    if (!ownsCompany(actor, companyId) || (!keeps && !deletes)) throw new Error("CLIENT_FEE_FORBIDDEN")
    const approves = mayApproveClientFees(actor)
    const [raw, today, clients] = await Promise.all([
        prisma.clientFeeSchedule.findMany({
            // Only those that can still add: rejected, stopped and those already added in full stay out, and none is cut off.
            where: { companyId, ...ofSeenClients(actor), stoppedAt: null, rejectedAt: null, OR: [{ approvedAt: null }, { nextDueOn: { not: null } }] },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            include: { client: { select: { id: true, name: true, nameAr: true, archivedAt: true } }, _count: { select: { expenses: true } } },
        }),
        todayFor(companyId),
        keeps ? prisma.client.findMany({
            where: { AND: [{ companyId, archivedAt: null }, seenClients(actor)] }, orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { id: true, name: true, nameAr: true },
        }) : [],
    ])
    const shown = raw.filter(row => (keeps ? ["active", "pending", "paused"] : ["pending"]).includes(clientFeeStatus(row)))
    return {
        approves, today, clients,
        rows: shown.map(row => {
            const status = clientFeeStatus(row)
            const open = !row.client.archivedAt
            return {
                id: row.id, client: { id: row.client.id, name: row.client.name, nameAr: row.client.nameAr },
                purpose: row.purpose, nameEntryId: row.nameEntryId, amount: row.amount.toFixed(2),
                everyMonths: row.everyMonths as FeeFrequency, dayOfMonth: row.dayOfMonth,
                nextDueOn: row.nextDueOn ? dayOf(row.nextDueOn) : null, status, updatedAt: row.updatedAt.toISOString(),
                mayEdit: open && keeps,
                mayPause: open && keeps && status === "active",
                mayResume: open && keeps && status === "paused",
                mayApprove: open && approves && status === "pending",
                mayReject: open && approves && status === "pending",
                mayDelete: deletes && status === "pending" && !row._count.expenses,
            }
        }),
    }
}

/**
 * Every night: whatever came due, in each company's own day. A missed night
 * is caught up the next, each addition on its own day.
 */
export async function postDueClientFees(now = new Date()) {
    // Tomorrow in UTC is past today in every zone the companies are in.
    const horizon = asDay(calendarDateStr(new Date(now.getTime() + 36 * 3600_000), "UTC"))
    const due = await prisma.clientFeeSchedule.findMany({
        where: { nextDueOn: { lte: horizon }, approvedAt: { not: null }, rejectedAt: null, pausedAt: null, stoppedAt: null, client: { archivedAt: null } },
        select: { id: true, clientId: true, companyId: true },
    })
    const zones = new Map<string, string>()
    let added = 0
    for (const row of due) {
        if (!zones.has(row.companyId)) zones.set(row.companyId, calendarDateStr(now, await filterTimeZone(row.companyId)))
        const today = zones.get(row.companyId)!
        added += await prisma.$transaction(async tx => {
            const client = await lockExpenseClient(tx, row.clientId)
            if (!client || client.archivedAt) return 0
            const schedule = await tx.clientFeeSchedule.findUnique({ where: { id: row.id } })
            return schedule ? postDue(tx, schedule, today) : 0
        })
    }
    return { schedules: due.length, added }
}

/**
 * A client archived stops its schedules for good, and whoever made each that
 * was still adding is told (§7.61). Called in the archive's own transaction.
 */
export async function stopClientFees(tx: Tx, client: { id: string; name: string; nameAr: string | null }) {
    const clientId = client.id
    const open = await tx.clientFeeSchedule.findMany({ where: { clientId, stoppedAt: null }, select: { id: true, companyId: true, createdById: true, approvedAt: true, rejectedAt: true, nextDueOn: true, purpose: true } })
    if (!open.length) return 0
    await tx.clientFeeSchedule.updateMany({ where: { id: { in: open.map(s => s.id) } }, data: { stoppedAt: new Date() } })
    for (const schedule of open) {
        await AuditLogService.log("STOP_CLIENT_FEE", "CLIENT_FEE", schedule.id, { tx, details: { companyId: schedule.companyId, clientId } })
        const adding = !schedule.rejectedAt && schedule.nextDueOn
        if (adding && schedule.createdById) {
            await NotificationService.notify(schedule.createdById, "CLIENT_FEE_STOPPED", {
                key: "notice_client_fee_stopped", params: { purpose: schedule.purpose, client: clientParam(client) },
            }, schedule.id, tx)
        }
    }
    return open.length
}
