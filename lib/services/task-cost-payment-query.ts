import type { CostFilters, TaskCostPaymentScope } from "@/lib/task-cost-payment"
import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { costNameOf, paidCostsWhere, pendingCostsWhere } from "@/lib/services/costs-query"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { prisma } from "@/lib/prisma"
import { costNamed } from "@/lib/saved-lists"
import { asRecord, namedParts } from "@/lib/costs-total"
import { taskCostsForPayment } from "@/lib/task-cost-reimbursement"
import { partSettled, shareWaitsOnPart } from "@/lib/former-parts"
import { shownStatus } from "@/lib/rating"
import { isReviewed } from "@/lib/task-reviewed"
import { paidTaskCosts } from "@/lib/paid-task-costs"
import { filterTimeZone } from "@/lib/services/filter-zone"
import { calendarDateStr } from "@/lib/time"

const taskSelect = {
    id: true,
    companyId: true,
    title: true,
    status: true,
    // What its status shows as (lib/rating.ts, shownStatus).
    completedUnratedAt: true,
    company: { select: { taskRatingOptional: true } },
    updatedAt: true,
    totalCost: true,
    memberCosts: true,
    memberPaymentStatus: true,
    // A removed person's share waits here until their part is approved (task transfer in place).
    formerParts: true,
    assignees: {
        select: { id: true, companyId: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
    },
    // Taken off in a transfer: their costs stay on the task and are paid to them (task transfer in place).
    formerAssignees: {
        select: { id: true, companyId: true, teamLeaderId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
    },
    costs: {
        select: {
            id: true, authorId: true, description: true, amount: true, fromAdvance: true, automaticPaymentFailure: true,
            reimbursement: {
                select: { id: true, paidAt: true, userId: true, amount: true, status: true, payWay: true, payslipYear: true, payslipMonth: true },
            },
        },
    },
} satisfies Prisma.TaskSelect

const noQuote = { rows: [], legacy: [], unresolvedCount: 0, total: 0, digest: null }

export async function taskCostPaymentQuote(
    actor: Actor & { id: string },
    filters: CostFilters,
    scope: TaskCostPaymentScope | { list: true },
    db: Prisma.TransactionClient = prisma,
) {
    if ("all" in scope ? !canCompanyWide(actor, "tasks.pay") : !can(actor, "tasks.pay")) {
        throw new Error("FORBIDDEN")
    }
    const base = await pendingCostsWhere(actor, filters, { requireTaskCompany: true, withApprovedParts: true })
    if (!base || (actor.role !== "SUPER_ADMIN" && !actor.companyId)) return noQuote

    const where: Prisma.TaskWhereInput = {
        AND: [
            base,
            ...("costId" in scope ? [{ costs: { some: { id: scope.costId } } }] : []),
        ],
    }
    const tasks = await db.task.findMany({ where, select: taskSelect })
    const name = filters.costNameId ? await costNameOf(actor, filters) : null
    if (filters.costNameId && !name) return noQuote
    const named = name ? new Set((await db.taskCost.findMany({ where: { task: where, ...costNamed(name) }, select: { id: true } })).map(cost => cost.id)) : null

    const peopleForDisplay = (people: (typeof tasks)[number]["assignees"]) =>
        people.map(({ id, companyId, teamLeaderId, firstName, lastName, firstNameAr, lastNameAr }) =>
            ({ id, companyId, teamLeaderId, firstName, lastName, firstNameAr, lastNameAr }))
    const legacy: {
        taskId: string; userId: string | null; amount: number; title: string; status: string; updatedAt: string
        recipient?: ReturnType<typeof peopleForDisplay>[number]
        assignees?: ReturnType<typeof peopleForDisplay>
    }[] = []
    const rows = tasks.flatMap(listed => {
        const task = { ...listed, assignees: [...listed.assignees, ...listed.formerAssignees] }
        const formerIds = listed.formerAssignees.map(person => person.id)
        const displayPeople = peopleForDisplay(task.assignees)
        const assignees = new Map(displayPeople.map(person => [person.id, person]))
        const costs = new Map(task.costs.map(cost => [cost.id, cost]))
        const namedLegacy = named
            ? new Map(namedParts([{ ...task, costs: task.costs.filter(cost => named.has(cost.id) && !cost.reimbursement) }], filters.employeeId)
                .map(part => [part.userId, part.amount]))
            : null
        return taskCostsForPayment(task, filters.employeeId).flatMap(part => {
            const recipient = part.userId ? assignees.get(part.userId) : undefined
            const target = { companyId: task.companyId, userId: part.userId, teamLeaderId: recipient?.teamLeaderId }
            if (!can(actor, "tasks.pay", target) || (recipient && recipient.companyId !== task.companyId)) return []
            if (part.userId && shareWaitsOnPart(task.formerParts, formerIds, part.userId)) return []
            // Not reviewed yet, only the shares of those taken off it whose
            // parts are approved are paid: the rest wait for its review.
            if (!isReviewed(task.status) && !(part.userId && formerIds.includes(part.userId) && partSettled(task.formerParts, part.userId))) return []
            if (part.kind === "legacy") {
                if ("costId" in scope) return []
                const amount = namedLegacy ? namedLegacy.get(part.userId) ?? 0 : part.amount
                if (amount > 0) legacy.push({
                    taskId: task.id, userId: part.userId, amount, title: task.title, status: shownStatus(task, task.company?.taskRatingOptional),
                    updatedAt: task.updatedAt.toISOString(), recipient, ...(part.userId === null && { assignees: displayPeople }),
                })
                return []
            }
            if (("costId" in scope && part.costId !== scope.costId) || (named && !named.has(part.costId))) return []
            return [{ ...part, title: task.title, companyId: task.companyId, recipient, status: shownStatus(task, task.company?.taskRatingOptional), updatedAt: task.updatedAt.toISOString(), fromAdvance: Number(costs.get(part.costId)?.fromAdvance ?? 0), automaticPaymentFailure: costs.get(part.costId)?.automaticPaymentFailure }]
        })
    })
    const lines = rows.map(row => JSON.stringify([row.companyId, row.taskId, row.costId, row.userId, row.amount.toFixed(2), row.reopenedReceiptId ?? null])).sort()
    return {
        rows,
        legacy,
        unresolvedCount: legacy.length,
        total: rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100,
        digest: rows.length ? createHash("sha256").update(lines.join("\n")).digest("hex") : null,
    }
}

/**
 * What's paid of the costs the Employee costs list shows, kept on it marked
 * paid (lib/paid-task-costs.ts), with the same filters and the same reach as
 * what's due: each part only where its payer may pay it. Read only: what's
 * paid is never paid again from here, and taskCostPaymentQuote, which pays,
 * never reads these.
 */
export async function paidCostsList(actor: Actor & { id: string }, filters: CostFilters) {
    if (!can(actor, "tasks.pay")) return []
    const where = await paidCostsWhere(actor, filters)
    if (!where || (actor.role !== "SUPER_ADMIN" && !actor.companyId)) return []
    const tasks = await prisma.task.findMany({
        where,
        select: {
            id: true, companyId: true, title: true, status: true, completedUnratedAt: true, company: taskSelect.company, updatedAt: true, totalCost: true, paymentStatus: true,
            memberCosts: true, memberPaymentStatus: true,
            // The people as the due list has them, so each shows the same.
            assignees: taskSelect.assignees,
            formerAssignees: taskSelect.formerAssignees,
            costs: {
                select: {
                    id: true, authorId: true, description: true, amount: true, fromAdvance: true,
                    reimbursement: { select: { userId: true, status: true, payWay: true, fromCustody: true, paidAt: true, payslipYear: true, payslipMonth: true } },
                },
            },
        },
    })
    const name = filters.costNameId ? await costNameOf(actor, filters) : null
    if (filters.costNameId && !name) return []
    const named = name ? new Set((await prisma.taskCost.findMany({ where: { task: where, ...costNamed(name) }, select: { id: true } })).map(cost => cost.id)) : null
    const zones = new Map<string, Promise<string>>()
    const zoneOf = (companyId: string) => {
        if (!zones.has(companyId)) zones.set(companyId, filterTimeZone(companyId))
        return zones.get(companyId)!
    }

    const rows = await Promise.all(tasks.map(async task => {
        if (!task.companyId) return []
        const companyId = task.companyId
        const parts = paidTaskCosts(task, filters.employeeId)
        // The company's zone, for the day each was paid: asked for only where one was.
        const zone = parts.some(part => part.how?.paidAt) ? await zoneOf(companyId) : null
        const people = new Map([...task.assignees, ...task.formerAssignees].map(person => [person.id, person]))
        return parts.flatMap(paidPart => {
            let part = paidPart
            // With a cost name picked, only its costs; a share or the task's own
            // part, paid as one amount, by what of it is costs of the name, as
            // the list showed it while due (namedParts).
            if (named && part.costId && !named.has(part.costId)) return []
            if (named && !part.costId) {
                const amount = namedShare(task, named, part.userId)
                if (amount <= 0) return []
                part = { ...part, amount }
            }
            const recipient = part.userId ? people.get(part.userId) : undefined
            if (part.userId && (!recipient || recipient.companyId !== companyId)) return []
            if (!can(actor, "tasks.pay", { companyId, userId: part.userId, teamLeaderId: recipient?.teamLeaderId })) return []
            const { how, ...rest } = part
            return [{
                ...rest,
                title: task.title,
                status: shownStatus(task, task.company?.taskRatingOptional),
                updatedAt: task.updatedAt.toISOString(),
                recipient,
                ...(part.userId === null && { assignees: [...people.values()] }),
                paid: how
                    ? { status: how.status, payWay: how.payWay, fromCustody: how.fromCustody, paidOn: how.paidAt && zone ? calendarDateStr(how.paidAt, zone) : null, payslip: how.payslip }
                    : { status: "PAID" as const, payWay: null, fromCustody: null, paidOn: null, payslip: null },
            }]
        })
    }))
    return rows.flat()
}

/**
 * Of a share, or the task's own part (no one's), what its costs of the picked
 * name come to, as namedParts counts them while due: each cost by whoever
 * spent it, where that's a share's, and less what a cash advance paid.
 */
export function namedShare(task: { memberCosts: unknown; costs: { id: string; authorId: string | null; amount: unknown; fromAdvance: unknown }[] }, named: Set<string>, userId: string | null) {
    const shares = asRecord(task.memberCosts)
    const piastres = task.costs
        .filter(cost => named.has(cost.id) && (cost.authorId && cost.authorId in shares ? cost.authorId : null) === userId)
        .reduce((sum, cost) => sum + Math.round(Number(cost.amount) * 100) - Math.round(Number(cost.fromAdvance ?? 0) * 100), 0)
    return piastres / 100
}

