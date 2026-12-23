import { prisma } from "@/lib/prisma"
import { assertStepUp } from "@/lib/step-up"
import { DEFAULT_TIME_ZONE, calendarDateStr } from "@/lib/time"
import type { CostFilters, TaskCostPaymentPreview, TaskCostPaymentScope } from "@/lib/task-cost-payment"
import { updateReimbursedTaskShares } from "./task-cost-payment-state"
import { taskCostPaymentQuote } from "./task-cost-payment-query"
import { can } from "@/lib/permissions/can"
import type { Locale } from "@/lib/translations"
import { personName } from "@/lib/names"
import { custodyPartOf } from "@/lib/expenses"
import { toMinor, toMajor } from "@/lib/payroll"
import type { PayrollMonthOf } from "@/lib/expense-payslip"
import { CashAdvanceService } from "./cash-advance.service"
import { ExpensePayslipService } from "./expense-payslip.service"
import { assertConfiguredReimbursementMethods } from "./reimbursement-methods"
import { manualReimbursementMethods } from "@/lib/reimbursement-methods"
import type { PayBackWay } from "@/lib/expenses"
import { ExpenseService } from "./expense.service"

type Payer = {
    user: Parameters<typeof taskCostPaymentQuote>[0] & {
        name?: string | null
        mfaEnabled?: boolean | null
        stepUpAt?: number | null
    }
}

type TaskCostPaymentMethod =
    | { way: "CASH" }
    | { way: "CUSTODY"; seenByRecipient: Record<string, number>; fromCustody?: number }
    | { way: "PAYSLIP"; seenByRecipient: Record<string, PayrollMonthOf> }

export async function recordTaskCostsPayment(
    session: Payer,
    filters: CostFilters,
    scope: TaskCostPaymentScope,
    digest: string,
    method: TaskCostPaymentMethod,
) {
    const payer = session.user
    if (!can(payer, "tasks.pay")) throw new Error("FORBIDDEN")
    await assertStepUp(session, "tasks.pay")

    return prisma.$transaction(async tx => {
        const initial = await taskCostPaymentQuote(payer, filters, scope, tx)
        if (!initial.digest || initial.digest !== digest) throw new Error("PAYMENT_LIST_CHANGED")

        if (method.way === "PAYSLIP" || initial.rows.some(row => row.reopenedReceiptId)) {
            const companies = [...new Set(initial.rows.map(row => row.companyId))].sort()
            for (const id of companies) {
                if (!id) throw new Error("PAYMENT_LIST_CHANGED")
                await ExpensePayslipService.lock(tx, id)
            }
        }
        const companyIds = [...new Set(initial.rows.flatMap(row => row.companyId ? [row.companyId] : []))].sort()
        const partial = method.way === "CUSTODY" && method.fromCustody !== undefined && method.fromCustody < initial.total
        const wanted: PayBackWay[] = partial ? [method.way, "CASH"] : [method.way]
        await assertConfiguredReimbursementMethods(tx, companyIds, wanted)
        const taskIds = [...new Set(initial.rows.map(row => row.taskId))].sort()
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ANY(${taskIds}) ORDER BY id FOR NO KEY UPDATE`
        const current = await taskCostPaymentQuote(payer, filters, scope, tx)
        if (current.digest !== digest) throw new Error("PAYMENT_LIST_CHANGED")

        const tasks = await tx.task.findMany({
            where: { id: { in: taskIds } },
            orderBy: { id: "asc" },
            select: {
                id: true, companyId: true, title: true,
                company: { select: { timezone: true } },
                costs: { select: { id: true, createdAt: true } },
            },
        })

        const byId = new Map(current.rows.map(item => [item.costId, item]))
        const recordedAt = new Date()
        const personId = payer.role === "SUPER_ADMIN" ? null : payer.id
        const payerForCustody = { ...payer, role: payer.role ?? undefined }
        const running = new Map<string, number>()
        const months = new Map<string, PayrollMonthOf>()
        const selectedPeople = [...new Set(current.rows.map(item => item.userId))].sort()
        if (method.way === "CUSTODY") {
            const holders = await tx.cashAdvanceEntry.findMany({
                where: { forTaskId: { in: taskIds } },
                select: { userId: true },
                distinct: ["userId"],
            })
            for (const id of [...new Set([...selectedPeople, ...holders.map(holder => holder.userId)])].sort()) {
                await CashAdvanceService.lockPerson(tx, id)
            }
            if (method.fromCustody !== undefined && current.rows.length !== 1) throw new Error("EXPENSE_CUSTODY_INVALID")
        }
        if (method.way === "PAYSLIP") {
            if (current.rows.some(row => row.reopenedReceiptId)) throw new Error("EXPENSE_PAYSLIP_UNAVAILABLE")
            const people = await tx.user.findMany({
                where: { id: { in: selectedPeople } },
                select: { id: true, companyId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
            })
            for (const person of people) {
                const month = person.companyId && await ExpenseService.payslipMonthOf(tx, person.companyId, person)
                if (!month) throw new Error("EXPENSE_PAYSLIP_UNAVAILABLE")
                const seen = method.seenByRecipient[person.id]
                if (month.year !== seen?.year || month.month !== seen?.month) throw new Error("PAYMENT_LIST_CHANGED")
                months.set(person.id, month)
            }
        }
        for (const task of tasks) {
            const { companyId } = task
            if (!companyId || !task.company) throw new Error("PAYMENT_LIST_CHANGED")
            for (const cost of task.costs) {
                const item = byId.get(cost.id)
                if (!item) continue
                const day = calendarDateStr(cost.createdAt, task.company.timezone ?? DEFAULT_TIME_ZONE)
                const amount = item.amount.toFixed(2)
                let fromCustody: number | null = null
                let before: number | undefined
                if (method.way === "CUSTODY") {
                    fromCustody = custodyPartOf(method.fromCustody ?? item.amount, item.amount)
                    if (fromCustody === null) throw new Error("EXPENSE_CUSTODY_INVALID")
                    before = running.get(item.userId)
                    if (before === undefined) {
                        const balance = await CashAdvanceService.runningForReimbursement(companyId, item.userId, tx)
                        if (balance === null) throw new Error("CASH_ADVANCES_OFF")
                        if (balance !== method.seenByRecipient[item.userId]) throw new Error("CUSTODY_BALANCE_CHANGED")
                        before = balance
                    }
                }
                const month = months.get(item.userId)
                if (method.way === "PAYSLIP" && !month) throw new Error("EXPENSE_PAYSLIP_UNAVAILABLE")
                const payDetails = {
                    status: month ? "APPROVED" as const : "PAID" as const,
                    payWay: method.way, paidAt: month ? null : recordedAt, paidById: personId,
                    fromCustody, payslipMonth: month?.month ?? null, payslipYear: month?.year ?? null,
                }
                let expenseId = item.reopenedReceiptId
                if (expenseId) {
                    const { count } = await tx.expense.updateMany({
                        where: { id: expenseId, companyId, taskCostId: cost.id, userId: item.userId, status: "APPROVED", payWay: "PAYSLIP", paidAt: null },
                        data: payDetails,
                    })
                    if (count !== 1) throw new Error("PAYMENT_LIST_CHANGED")
                } else {
                    const expense = await tx.expense.create({
                        data: {
                            companyId, taskCostId: cost.id, userId: item.userId, amount,
                            spentOn: new Date(`${day}T00:00:00Z`),
                            purpose: (item.description?.trim() || task.title.trim() || task.id).slice(0, 200),
                            addedById: personId, decidedById: personId, decidedAt: recordedAt,
                            ...payDetails,
                        },
                        select: { id: true },
                    })
                    expenseId = expense.id
                }
                if (fromCustody !== null && before !== undefined) {
                    await CashAdvanceService.spendOnExpense(tx, companyId, item.userId, fromCustody, expenseId, payerForCustody, before)
                    running.set(item.userId, toMajor(toMinor(before) - toMinor(fromCustody)))
                }
                await tx.auditLog.create({
                    data: {
                        action: "PAY_EXPENSE", entityType: "EXPENSE", entityId: expenseId, companyId,
                        userId: personId, superAdminId: personId ? null : payer.id,
                        details: {
                            companyId, taskId: task.id, costId: cost.id, forUserId: item.userId, amount, way: method.way,
                            ...(month
                                ? { payslipYear: month.year, payslipMonth: month.month }
                                : { fromCustody: (fromCustody ?? 0).toFixed(2), inCash: toMajor(toMinor(amount) - toMinor(fromCustody ?? 0)).toFixed(2) }),
                        },
                    },
                })
            }
        }

        if (method.way !== "PAYSLIP") await updateReimbursedTaskShares(tx, current.rows, payerForCustody)
        return { count: current.rows.length, amount: current.total }
    }, { timeout: 120_000 })
}

export async function previewTaskCostsPayment(
    payer: Payer["user"],
    filters: CostFilters,
    scope: TaskCostPaymentScope,
    locale: Locale,
): Promise<TaskCostPaymentPreview> {
    const quote = await taskCostPaymentQuote(payer, filters, scope)
    const people = new Map(quote.rows.map(({ userId, recipient, companyId }) => [userId, { recipient, companyId }]))
    const eligiblePeople = await prisma.user.findMany({
        where: { id: { in: [...people.keys()] } },
        select: { id: true, companyId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
    })
    const offers = await Promise.all(eligiblePeople.map(async person => {
        const companyId = people.get(person.id)?.companyId
        if (!companyId || companyId !== person.companyId) return { userId: person.id, running: null, payslip: null, methods: [] }
        const [running, payslip, company] = await Promise.all([
            CashAdvanceService.runningForReimbursement(companyId, person.id),
            quote.rows.some(row => row.userId === person.id && row.reopenedReceiptId)
                ? null : ExpenseService.payslipMonthOf(prisma, companyId, person),
            prisma.company.findUnique({ where: { id: companyId }, select: { reimbursementMethods: true } }),
        ])
        const methods = manualReimbursementMethods(company?.reimbursementMethods ?? [], { custody: running !== null, payslip: !!payslip })
        return { userId: person.id, running, payslip, methods }
    }))
    return {
        digest: quote.digest, total: quote.total, unresolvedCount: quote.unresolvedCount, offers,
        rows: quote.rows.map(({ costId, title, description, amount, userId, recipient }) => ({
            costId, title, description, amount, userId,
            recipient: recipient ? personName(recipient, locale) : "",
        })),
    }
}
