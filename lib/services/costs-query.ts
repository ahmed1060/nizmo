import type { CostFilters } from "@/lib/task-cost-payment"
export type { CostFilters } from "@/lib/task-cost-payment"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { can, grantFor, type Actor } from "@/lib/permissions/can"
import { teamMemberWhere } from "@/lib/team-scope"
import { dayRangeIn } from "@/lib/services/filter-zone"
import { placeFilters } from "@/lib/place-filters"
import { createHash } from "node:crypto"
import { dueParts, namedParts, partsLine } from "@/lib/costs-total"
import { costNamed, withCostNamed, type FilterName } from "@/lib/saved-lists"
import { ListService } from "@/lib/services/list.service"

/**
 * A task in which this member's share of the cost is still to pay: more than
 * nothing, and not marked paid (`shareOwed` in lib/cost-shares.ts). A share
 * with no status is unpaid, and is asked for apart: to Postgres a missing
 * key is no value at all, which "not paid" alone leaves out.
 */
export const unpaidShareOf = (userId: string) => ({
    AND: [
        { memberCosts: { path: [userId], gt: 0 } },
        {
            OR: [
                { memberPaymentStatus: { path: [userId], not: "PAID" } },
                { memberPaymentStatus: { path: [userId], equals: Prisma.DbNull } },
            ],
        },
    ],
})

/**
 * The company whose costs these are: the payer's own, or a Super Admin's
 * chosen one, or every company (null) for a Super Admin who chose none.
 * Undefined when there's nothing to list: no company, or a name that's none.
 */
async function companyInView(user: Actor & { id: string }, filters: CostFilters): Promise<string | null | undefined> {
    if (user.role === "SUPER_ADMIN") {
        if (!filters.company) return null
        const company = await prisma.company.findUnique({ where: { name: filters.company }, select: { id: true } })
        return company ? company.id : undefined
    }
    return user.companyId ?? undefined
}

/** The saved cost name `costNameId` picks, in the company in view; null for one that's none there. */
export async function costNameOf(user: Actor & { id: string }, filters: CostFilters): Promise<FilterName | null> {
    if (!filters.costNameId) return null
    const companyId = await companyInView(user, filters)
    if (companyId === undefined) return null
    return ListService.filterName("COST_NAME", filters.costNameId, companyId)
}

/**
 * Which costs wait to be paid, for the Costs page and for its "Mark all as
 * paid" (POST /api/tasks/payment/bulk).
 *
 * One query for both, so the button pays the list shown and nothing else. The
 * route built its own, and for a Super Admin it had no company in it: the page
 * listed the chosen company's costs, and the button paid every company's.
 *
 * The company is the payer's own, or a Super Admin's chosen one. A name that
 * matches no company is nothing, not every company. Null means there's
 * nothing to list or pay.
 */
/**
 * Someone on the task, or someone taken off it in a transfer, whose costs stay
 * on it under their name and are still theirs to be paid (task transfer in place).
 */
export function onTaskOrTakenOff(person: Prisma.UserWhereInput): Prisma.TaskWhereInput {
    return { OR: [{ assignees: { some: person } }, { formerAssignees: { some: person } }] }
}

export async function pendingCostsWhere(
    user: Actor & { id: string },
    filters: CostFilters,
    options?: { requireTaskCompany?: boolean; withApprovedParts?: boolean },
): Promise<{ AND: any[] } | null> {
    const companyId = await companyInView(user, filters)
    if (companyId === undefined) return null

    const reviewed = [{ status: "APPROVED" }, { status: "AWAITING_RATING" }, { status: "COMPLETED" }, { status: "REJECTED" }]
    const where = {
        AND: [
            // Reviewed work, and, for the Costs page's own list, work still
            // under way that someone was taken off: their part, once approved,
            // is paid from there before the task's review (task transfer in
            // place). Which of its shares are payable is the list's to say.
            { OR: options?.withApprovedParts ? [...reviewed, { formerAssignees: { some: {} } }] : reviewed },
            { totalCost: { gt: 0 } },
            { paymentStatus: "PENDING_PAYMENT" },
        ] as any[],
    }
    if (options?.requireTaskCompany) {
        where.AND.push({ companyId: companyId ?? { not: null } })
    } else if (companyId) {
        where.AND.push(onTaskOrTakenOff({ companyId }))
    }

    // A Team Leader pays their team's tasks — tasks.pay at TEAM scope, the rule
    // every single-task payment route applies through verifyResourceAccess.
    if (grantFor(user, "tasks.pay") === "TEAM") where.AND.push(onTaskOrTakenOff(teamMemberWhere(user.id)))

    // One employee's costs are their shares still to pay, as their cards
    // show, and Mark all as paid pays those, not the rest of each task.
    if (filters.employeeId) where.AND.push(onTaskOrTakenOff({ id: filters.employeeId }), unpaidShareOf(filters.employeeId))
    if (filters.search) where.AND.push({ title: { contains: filters.search, mode: "insensitive" } })
    // Days where the company is, not on the server's clock.
    const updatedAt = await dayRangeIn(filters.dateFrom, filters.dateTo, companyId)
    if (updatedAt) where.AND.push({ updatedAt })
    // So Mark all as paid pays only the client's, or the location's, shown.
    where.AND.push(...placeFilters(filters.clientId, filters.locationId))
    // With a cost of the name still due, picked as it or typed the same (§5.9).
    if (filters.costNameId) where.AND.push(await namedDue(where, await ListService.filterName("COST_NAME", filters.costNameId, companyId), filters.employeeId))

    return where
}

/**
 * The tasks with something paid that the Costs page's Employee costs list
 * keeps, marked paid, beside what's still due (lib/paid-task-costs.ts): with
 * a cost paid back, or added to a payslip or settlement, the task paid, or
 * any task the list's own query reads, whose shares may be paid one by one.
 * The list's filters as pendingCostsWhere has them; with a cost name picked,
 * tasks with a cost of it. Null where there's nothing to list.
 */
export async function paidCostsWhere(user: Actor & { id: string }, filters: CostFilters): Promise<{ AND: any[] } | null> {
    const companyId = await companyInView(user, filters)
    if (companyId === undefined) return null

    const reviewed = [{ status: "APPROVED" }, { status: "AWAITING_RATING" }, { status: "COMPLETED" }, { status: "REJECTED" }]
    const where = {
        AND: [
            {
                OR: [
                    { paymentStatus: "PAID" },
                    { costs: { some: { reimbursement: { is: { status: { in: ["PAID", "APPROVED"] } } } } } },
                    { paymentStatus: "PENDING_PAYMENT", OR: [...reviewed, { formerAssignees: { some: {} } }] },
                ],
            },
            { totalCost: { gt: 0 } },
            { companyId: companyId ?? { not: null } },
        ] as any[],
    }
    if (grantFor(user, "tasks.pay") === "TEAM") where.AND.push(onTaskOrTakenOff(teamMemberWhere(user.id)))
    if (filters.employeeId) where.AND.push(onTaskOrTakenOff({ id: filters.employeeId }))
    if (filters.search) where.AND.push({ title: { contains: filters.search, mode: "insensitive" } })
    const updatedAt = await dayRangeIn(filters.dateFrom, filters.dateTo, companyId)
    if (updatedAt) where.AND.push({ updatedAt })
    where.AND.push(...placeFilters(filters.clientId, filters.locationId))
    if (filters.costNameId) where.AND.push(withCostNamed(await ListService.filterName("COST_NAME", filters.costNameId, companyId)))
    return where
}

/**
 * Of a list's tasks, those with a cost of the name still due, as the Costs
 * page's cards show them (namedParts), so it counts and pages only those. A
 * task whose costs of it are all in shares paid already, or with an
 * employee picked, all someone else's, has none. Whose share each cost is in
 * is in the task's JSON, by person, which a Prisma filter can't match to
 * each cost's author.
 */
async function namedDue(where: { AND: any[] }, name: FilterName | null, employeeId?: string) {
    if (!name) return withCostNamed(null)
    const tasks = await prisma.task.findMany({
        where: { AND: [...where.AND, withCostNamed(name)] },
        select: { id: true, memberCosts: true, memberPaymentStatus: true, costs: { where: costNamed(name), select: { authorId: true, amount: true, fromAdvance: true } } },
    })
    return { id: { in: [...new Set(namedParts(tasks, employeeId).map(p => p.taskId))] } }
}

/**
 * What the Costs page's list owes, as "Mark all as paid" confirms it
 * (CLIENTS_PLAN.md §4.1): how many parts are due, what they come to, the
 * tasks they're on, and a digest of exactly those parts. The button sends
 * the digest back; it pays only if the list still comes to the same.
 */
export async function pendingCostsSnapshot(where: { AND: any[] }, employeeId?: string | null, db: { task: { findMany: (args: any) => Promise<any[]> } } = prisma) {
    const tasks = await db.task.findMany({ where, select: { id: true, totalCost: true, memberCosts: true, memberPaymentStatus: true } })
    return snapshotOf(tasks, employeeId)
}

/** With an employee picked, their shares only, as Mark all as paid pays then. */
export function snapshotOf(tasks: { id: string; totalCost: unknown; memberCosts: unknown; memberPaymentStatus: unknown }[], employeeId?: string | null) {
    const rows = tasks.map(t => ({ ...t, totalCost: Number(t.totalCost) }))
    const parts = dueParts(rows, employeeId)
    return {
        count: parts.length,
        // To the piastre, as the parts are.
        amount: Math.round(parts.reduce((sum, p) => sum + p.amount, 0) * 100) / 100,
        taskIds: [...new Set(parts.map(p => p.taskId))],
        digest: createHash("sha256").update(partsLine(parts)).digest("hex"),
        rows,
    }
}

/**
 * What the company owes this person for their costs, as the Costs page lists
 * it for them and Mark all as paid would pay it (CLIENTS_PLAN.md §4.1):
 * offered at hand-over to whoever pays costs (§7.3), with the digest that
 * pays exactly that.
 */
export async function owedTo(user: Actor & { id: string }, personId: string, companyId: string) {
    if (!can(user, "tasks.pay")) return null
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { reimbursementMethods: true } })
    if (company?.reimbursementMethods?.length && !company.reimbursementMethods.includes("CASH")) return null
    const where = await pendingCostsWhere(user, { employeeId: personId })
    if (!where) return null
    const { count, amount, digest, taskIds } = await pendingCostsSnapshot(where, personId)
    if (count === 0 || await prisma.expense.findFirst({
        where: { userId: personId, taskCost: { taskId: { in: taskIds } } },
        select: { id: true },
    })) return null
    return { count, amount, digest }
}
