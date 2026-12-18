import type { CostFilters, TaskCostPaymentScope } from "@/lib/task-cost-payment"
import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { costNameOf, pendingCostsWhere } from "@/lib/services/costs-query"
import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { prisma } from "@/lib/prisma"
import { costNamed } from "@/lib/saved-lists"
import { namedParts } from "@/lib/costs-total"
import { taskCostsForPayment } from "@/lib/task-cost-reimbursement"
import { partSettled, shareWaitsOnPart } from "@/lib/former-parts"
import { isReviewed } from "@/lib/task-reviewed"

const taskSelect = {
    id: true,
    companyId: true,
    title: true,
    status: true,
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
                    taskId: task.id, userId: part.userId, amount, title: task.title, status: task.status,
                    updatedAt: task.updatedAt.toISOString(), recipient, ...(part.userId === null && { assignees: displayPeople }),
                })
                return []
            }
            if (("costId" in scope && part.costId !== scope.costId) || (named && !named.has(part.costId))) return []
            return [{ ...part, title: task.title, companyId: task.companyId, recipient, status: task.status, updatedAt: task.updatedAt.toISOString(), fromAdvance: Number(costs.get(part.costId)?.fromAdvance ?? 0), automaticPaymentFailure: costs.get(part.costId)?.automaticPaymentFailure }]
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
