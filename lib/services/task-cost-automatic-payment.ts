import type { Prisma } from "@prisma/client"
import { automaticReimbursementMethod } from "@/lib/reimbursement-methods"
import { taskCostsForPayment } from "@/lib/task-cost-reimbursement"
import { calendarDateStr } from "@/lib/time"
import type { PayrollMonthOf } from "@/lib/expense-payslip"
import { CashAdvanceService, type Mover } from "./cash-advance.service"
import { ExpensePayslipService } from "./expense-payslip.service"
import { ExpenseService } from "./expense.service"
import { updateReimbursedTaskShares } from "./task-cost-payment-state"
import { costStillToPay } from "@/lib/former-parts"

export async function taskReimbursementMethod(tx: Prisma.TransactionClient, companyId: string) {
    await ExpensePayslipService.lock(tx, companyId)
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR SHARE`
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { reimbursementMethods: true } })
    return automaticReimbursementMethod(company?.reimbursementMethods ?? [])
}

type AutomaticWay = "CUSTODY" | "PAYSLIP"

/**
 * Makes the task's costs not yet payable payable, and pays them where the
 * company pays automatically. At the task's review, everyone's; at the review
 * of a part someone taken off it handed in (task transfer in place), only
 * theirs, and, before the task's own review, only their share is marked paid.
 */
export async function autoReimburseNewTaskCosts(tx: Prisma.TransactionClient, id: string, way: AutomaticWay | null, reviewedBy: Mover, part?: { authorId: string; sharesOnly: boolean }) {
    const task = await tx.task.findUnique({
        where: { id },
        select: {
            id: true, companyId: true, title: true, totalCost: true, memberCosts: true, memberPaymentStatus: true,
            company: { select: { timezone: true } },
            assignees: {
                select: { id: true, companyId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
            },
            // Someone taken off the task in a transfer keeps their costs on it,
            // under their name, and is paid for them as before (task transfer in place).
            formerAssignees: {
                select: { id: true, companyId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
            },
            costs: { select: {
                id: true, authorId: true, description: true, amount: true, fromAdvance: true, createdAt: true, payableAt: true,
                reimbursement: { select: { userId: true, amount: true, status: true, payWay: true, payslipYear: true, payslipMonth: true } },
            } },
        },
    })
    if (!task) return
    const pending = task.costs.filter(cost => costStillToPay(cost) && (!part || cost.authorId === part.authorId))
    if (!pending.length) return
    const now = new Date()
    await tx.taskCost.updateMany({ where: { id: { in: pending.map(cost => cost.id) } }, data: { payableAt: now } })
    if (!way || !task.companyId || !task.company) return

    const { companyId, company } = task
    const everyone = [...task.assignees, ...task.formerAssignees]
    const due = taskCostsForPayment({ ...task, assignees: everyone })
    const exact = new Map(due.flatMap(row => row.kind === "cost" ? [[row.costId, row] as const] : []))
    const people = new Map(everyone.map(person => [person.id, person]))
    const receipts: { taskId: string; userId: string }[] = []
    const recordedBy = reviewedBy.role === "SUPER_ADMIN" ? null : reviewedBy.id

    for (const cost of pending) {
        const payable = exact.get(cost.id)
        const person = payable && people.get(payable.userId)
        let month: PayrollMonthOf | null = null
        let balance: number | null = null
        let failure: string | null = null
        if (!payable || !person || person.status === "DELETED") {
            failure = "REIMBURSEMENT_RECIPIENT_UNAVAILABLE"
        } else if (way === "CUSTODY") {
            balance = await CashAdvanceService.runningForReimbursement(companyId, person.id, tx)
            if (balance === null) failure = "CASH_ADVANCES_OFF"
        } else {
            month = await ExpenseService.payslipMonthOf(tx, companyId, person)
            if (!month) failure = "EXPENSE_PAYSLIP_UNAVAILABLE"
        }
        if (failure || !payable) {
            await tx.taskCost.update({ where: { id: cost.id }, data: { automaticPaymentFailure: failure } })
            continue
        }

        const day = calendarDateStr(cost.createdAt, company.timezone)
        const amount = payable.amount.toFixed(2)
        const ledger = await tx.expense.create({
            data: {
                companyId, userId: payable.userId, taskCostId: cost.id, amount,
                spentOn: new Date(`${day}T00:00:00Z`), purpose: (cost.description?.trim() || task.title.trim() || id).slice(0, 200),
                addedById: recordedBy, decidedAt: now, decidedById: recordedBy,
                status: month ? "APPROVED" : "PAID", payWay: way, fromCustody: way === "CUSTODY" ? amount : null,
                paidAt: month ? null : now, paidById: recordedBy, payslipYear: month?.year, payslipMonth: month?.month,
            },
            select: { id: true },
        })
        if (balance !== null) {
            await CashAdvanceService.spendOnExpense(tx, companyId, payable.userId, payable.amount, ledger.id, reviewedBy, balance)
            receipts.push({ taskId: id, userId: payable.userId })
        }
        await tx.auditLog.create({
            data: {
                action: "PAY_EXPENSE", entityType: "EXPENSE", entityId: ledger.id,
                userId: recordedBy, superAdminId: recordedBy ? null : reviewedBy.id,
                details: { companyId, taskId: id, costId: cost.id, forUserId: payable.userId, amount, way, automatic: true },
            },
        })
    }
    await updateReimbursedTaskShares(tx, receipts, reviewedBy, { sharesOnly: !!part?.sharesOnly })
}
