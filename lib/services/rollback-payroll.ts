import { Prisma } from "@prisma/client"
import { toDateString } from "@/lib/attendance/calendar"
import { changesOf } from "@/lib/audit-changes"
import { DEBT_RECOVERY_SOURCE } from "@/lib/debt-recovery"
import { EXPENSE_SOURCE } from "@/lib/expense-payslip"
import { toMajor, toMinor } from "@/lib/payroll"
import { closeDateOf, monthKeyOf, nextMonth } from "@/lib/payroll-period"
import type { RollbackBack, RollbackClosed } from "@/lib/rollback"
import { installmentOfLabel, SALARY_ADVANCE_SOURCE } from "@/lib/salary-advance-repay"
import { calendarDateStr, startOfDayIn } from "@/lib/time"
import { lockMonths } from "./attendance-lock"
import { AuditLogService } from "./audit-log.service"
import { ExpensePayslipService } from "./expense-payslip.service"
import { keepPayslips, PAYSLIP_READ } from "./payslip-notices"
import { closed, itemsOf, standingLatest, type Db, type RolledBackBy, type RollbackKind } from "./rollback-kind"
import { shareDueAgain } from "./rollback-payments"
import { openAdvances } from "./rollback-requests"

/**
 * Rolling back a month's payroll (LATER_CHANGES_PLAN.md §7.85): one marked
 * paid is approved again, and the latest one approved a draft again, with
 * everything its approval did put back: what it took of debts and salary
 * advances, the expenses it paid, the settlements it carried, the days it
 * froze. Read from what the month kept, its payslips' lines above all, never
 * worked out again. Nothing sent to anyone is taken back, so a month with a
 * payslip emailed stays approved.
 */

/** Overtime nobody had decided, as an approval rejected it by itself until §7.85. */
const AUTO_REJECTED = "Not approved before payroll"

const TASK = { select: { taskId: true, task: { select: { status: true, paymentStatus: true, ratingDue: true, memberPaymentStatus: true, ratings: { select: { id: true }, take: 1 } } } } } as const
const EXPENSE = { id: true, userId: true, amount: true, taskCost: TASK } as const
type PaidExpense = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE }>

const RUN = {
    id: true, companyId: true, year: true, month: true, status: true, approvedAt: true, approvedById: true, paidAt: true, paidById: true,
    periodStart: true, periodEnd: true, payday: true, paydayChanged: true, attendanceIncluded: true, updatedAt: true,
    company: { select: { name: true, nameAr: true, timezone: true, payrollCloseDay: true, payslipsVisible: true } },
} as const
type Run = Prisma.PayrollRunGetPayload<{ select: typeof RUN }>

/** What a rollback puts back, by what it's read from. Empty of what the month hasn't. */
type Did = {
    payslips: number
    netMinor: number
    /** What it took of each debt, and the debts it left. */
    recovered: { id: string; minor: number }[]
    carried: string[]
    advances: { id: string; number: number; to: number }[]
    /** Whose salary advance it took the last of: open again, each beside any other they have since. */
    repaid: string[]
    expenses: PaidExpense[]
    settlements: number
    days: number
    overtime: string[]
}
type Row = { run: Run; did: Did }

const keyOf = (run: Pick<Run, "year" | "month">) => monthKeyOf(run.year, run.month)

/** The days it counted: as it kept them, or its calendar month for one approved before it kept any. */
function periodOf(run: Run): { from: string; to: string } {
    return {
        from: run.periodStart ? toDateString(run.periodStart) : `${keyOf(run)}-01`,
        to: run.periodEnd ? toDateString(run.periodEnd) : closeDateOf(run.year, run.month, null),
    }
}

/** What an approved month's own rows say its approval did, and why it can't be undone, where something it touched has changed since. */
async function approvalDid(db: Db, run: Run): Promise<{ why: RollbackClosed | null; did: Did }> {
    const payslips = await db.payslip.findMany({
        where: { payrollRunId: run.id, excluded: false },
        select: { id: true, userId: true, netAmount: true, lines: { where: { source: { in: [DEBT_RECOVERY_SOURCE, SALARY_ADVANCE_SOURCE, EXPENSE_SOURCE] } }, select: { source: true, sourceId: true, label: true, amount: true } } },
    })
    const lines = payslips.flatMap(p => p.lines.map(l => ({ ...l, userId: p.userId, minor: toMinor(l.amount.toString()) })))
    let moved = false

    const taken = new Map<string, number>()
    for (const l of lines) if (l.source === DEBT_RECOVERY_SOURCE && l.sourceId) taken.set(l.sourceId, (taken.get(l.sourceId) ?? 0) + l.minor)
    const debts = taken.size === 0 ? [] : await db.debt.findMany({ where: { id: { in: [...taken.keys()] } }, select: { id: true, status: true, recoveredAmount: true } })
    // Written off since, or what it took isn't on it.
    if (debts.length < taken.size || debts.some(d => d.status === "WAIVED" || toMinor(d.recoveredAmount.toString()) < taken.get(d.id)!)) moved = true

    const carried = await db.debt.findMany({ where: { source: "PAYSLIP_CARRY", sourceId: { in: payslips.map(p => p.id) } }, select: { id: true, status: true, recoveredAmount: true } })
    if (carried.some(d => d.status !== "OUTSTANDING" || Number(d.recoveredAmount) > 0)) moved = true

    const advances: Did["advances"] = []
    for (const l of lines) {
        if (l.source !== SALARY_ADVANCE_SOURCE || !l.sourceId) continue
        const of = installmentOfLabel(l.label)
        if (!of) { moved = true; continue }
        advances.push({ id: l.sourceId, number: of.number, to: of.to ?? of.number })
    }
    const rows = advances.length === 0 ? [] : await db.salaryAdvance.findMany({
        where: { id: { in: advances.map(a => a.id) } },
        select: { id: true, userId: true, status: true, months: true, installmentsPaid: true, repaidAt: true, settleBy: true, atEnd: true, movedYear: true, movedMonth: true },
    })
    const byId = new Map(rows.map(r => [r.id, r]))
    const repaid = [...new Set(rows.filter(r => r.repaidAt !== null).map(r => r.userId))].sort()
    // Asked for since, where the company lets each have one: theirs wouldn't be asked for beside it (Codex on PR 683).
    const another = (await openAdvances(db, repaid.map(userId => ({ companyId: run.companyId, userId })))).length > 0
    for (const a of advances) {
        const r = byId.get(a.id)
        // As it left each: settled another way, or its next installment moved past this month, since, and taking
        // this month's again wouldn't be what was agreed.
        if (!r || r.status !== "APPROVED" || r.installmentsPaid !== a.to || r.atEnd
            || (r.settleBy !== null && !(r.settleBy === "PAYROLL" && a.to === r.months))
            || (r.movedYear !== null && r.movedMonth !== null && monthKeyOf(r.movedYear, r.movedMonth) > keyOf(run))) moved = true
    }

    const paidBack = new Map<string, number>()
    for (const l of lines) if (l.source === EXPENSE_SOURCE) paidBack.set(l.userId, (paidBack.get(l.userId) ?? 0) + l.minor)
    const expenses = paidBack.size === 0 ? [] : await db.expense.findMany({
        where: { companyId: run.companyId, userId: { in: [...paidBack.keys()] }, payWay: "PAYSLIP", status: "PAID", payslipYear: run.year, payslipMonth: run.month },
        orderBy: { id: "asc" }, select: EXPENSE,
    })
    for (const [userId, minor] of paidBack) {
        if (expenses.filter(e => e.userId === userId).reduce((sum, e) => sum + toMinor(e.amount.toString()), 0) !== minor) moved = true
    }

    const settlements = await db.finalSettlement.count({ where: { payrollRunId: run.id, status: "APPROVED" } })
    const days = await db.attendanceDay.count({ where: { lockedByPayrollRunId: run.id } })
    const { from, to } = periodOf(run)
    const overtime = await db.overtimeApproval.findMany({
        where: {
            companyId: run.companyId, status: "REJECTED", note: AUTO_REJECTED, decidedById: run.approvedById ?? "system",
            date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
        },
        select: { id: true },
    })
    return {
        why: moved ? "PAYROLL_MOVED" : another ? "PAYROLL_ADVANCE" : ratedSince(expenses) ? "RATED" : null,
        did: {
            payslips: payslips.length, netMinor: payslips.reduce((sum, p) => sum + toMinor(p.netAmount.toString()), 0),
            recovered: [...taken].map(([id, minor]) => ({ id, minor })), carried: carried.map(d => d.id), advances, repaid, expenses, settlements, days,
            overtime: overtime.map(o => o.id),
        },
    }
}

/** Whether a task was rated once one of these paid the last of it: the rating goes first, as with any payment (Codex on PR 599). */
const ratedSince = (expenses: readonly PaidExpense[]) =>
    expenses.some(e => e.taskCost?.task.paymentStatus === "PAID" && e.taskCost.task.ratings.length > 0)

/** The expenses the settlements a paid month carried were paid with. */
const settledWith = (db: Db, run: Run) => db.expense.findMany({
    where: { companyId: run.companyId, payWay: "SETTLEMENT", status: "PAID", finalSettlement: { payrollRunId: run.id, status: "PAID" } },
    orderBy: { id: "asc" }, select: EXPENSE,
})

/** Those of these months a final settlement counted since they were approved: made for someone with a payslip in one. `paid` for one it read as paid out, which is only the month they left in. */
async function countedBySettlement(db: Db, runs: Run[], paid: boolean): Promise<Set<string>> {
    const out = new Set<string>()
    for (const run of runs) {
        if (!run.approvedAt) continue
        const after = nextMonth(run.year, run.month), tz = run.company.timezone
        const leaving = paid ? {
            paidAmount: { gt: 0 },
            lastWorkingDay: { gte: startOfDayIn(new Date(`${keyOf(run)}-01T12:00:00Z`), tz), lt: startOfDayIn(new Date(`${monthKeyOf(after.year, after.month)}-01T12:00:00Z`), tz) },
        } : {}
        const counted = await db.finalSettlement.count({
            where: { companyId: run.companyId, createdAt: { gt: run.approvedAt }, ...leaving, user: { payslips: { some: { payrollRunId: run.id, excluded: false } } } },
        })
        if (counted > 0) out.add(run.id)
    }
    return out
}

/** Who did it, where there's somebody to tell: never whoever rolls it back. */
async function whoDid(db: Db, id: string | null): Promise<{ user: string | null; superAdmin: string | null }> {
    if (!id) return { user: null, superAdmin: null }
    const user = await db.user.findUnique({ where: { id }, select: { id: true, status: true } })
    if (user) return { user: user.status === "ARCHIVED" || user.status === "DELETED" ? null : user.id, superAdmin: null }
    const admin = await db.superAdmin.findUnique({ where: { id }, select: { id: true } })
    return { user: null, superAdmin: admin?.id ?? null }
}

async function tell({ by }: RolledBackBy, whose: string | null, key: "notice_payroll_approval_rolled_back" | "notice_payroll_paid_rolled_back", run: Run) {
    const { user, superAdmin } = await whoDid(by.tx, whose)
    const { NotificationService } = await import("./notification.service")
    const text = { key, params: { month: { month: keyOf(run) } } }
    const page = `/dashboard/payroll?year=${run.year}&month=${run.month}`
    if (user) await NotificationService.notifyMany([user], "PAYROLL_ROLLED_BACK", text, page, by.tx)
    if (superAdmin && superAdmin !== by.superAdminId) await NotificationService.notifySuperAdmins([superAdmin], "PAYROLL_ROLLED_BACK", text, page, by.tx)
}

/** What the dialog lists, each only where the month has any. */
const some = (what: RollbackBack["what"], n: number): RollbackBack[] => (n > 0 ? [{ what, n }] : [])

export const PAYROLLS: RollbackKind<Row> = {
    actions: ["APPROVE_PAYROLL", "MARK_PAYROLL_PAID"],
    async read(db, entries, whole) {
        const ids = itemsOf(entries)
        const runs = await db.payrollRun.findMany({ where: { id: { in: ids } }, select: RUN })
        const approval = await standingLatest(db, ids, ["APPROVE_PAYROLL"])
        const payment = await standingLatest(db, ids, ["MARK_PAYROLL_PAID"])
        const stands = (run: Run, action: string) => entries.some(e => e.entityId === run.id && e.action === action && (action === "APPROVE_PAYROLL" ? approval : payment).get(run.id) === e.id)

        // Approved, and its approval's own entry asked about: what else closes it.
        const approved = runs.filter(r => r.status === "APPROVED" && stands(r, "APPROVE_PAYROLL"))
        const why = new Map<string, RollbackClosed>(), did = new Map<string, Did>()
        const others = approved.length === 0 ? [] : await db.payrollRun.findMany({
            where: { companyId: { in: [...new Set(approved.map(r => r.companyId))] }, status: { in: ["APPROVED", "PAID"] } }, select: { companyId: true, year: true, month: true },
        })
        const emailed = new Set(approved.length === 0 ? [] : (await db.payslip.findMany({
            where: { payrollRunId: { in: approved.map(r => r.id) }, emailedAt: { not: null } }, distinct: ["payrollRunId"], select: { payrollRunId: true },
        })).map(p => p.payrollRunId))
        const settled = await countedBySettlement(db, approved, false)
        for (const run of approved) {
            if (others.some(o => o.companyId === run.companyId && monthKeyOf(o.year, o.month) > keyOf(run))) why.set(run.id, "PAYROLL_LATER")
            else if (emailed.has(run.id)) why.set(run.id, "PAYROLL_SENT")
            else if (settled.has(run.id)) why.set(run.id, "PAYROLL_SETTLED")
            else {
                const found = await approvalDid(db, run)
                did.set(run.id, found.did)
                const since = found.why ?? await attendanceSince(db, run)
                if (since) why.set(run.id, since)
            }
        }

        const paid = runs.filter(r => r.status === "PAID" && stands(r, "MARK_PAYROLL_PAID"))
        const counted = await countedBySettlement(db, paid, true)
        const paidWith = new Map<string, PaidExpense[]>()
        for (const run of paid) paidWith.set(run.id, await settledWith(db, run))

        const told = new Map<string, boolean>()
        if (whole) for (const e of entries) {
            const run = runs.find(r => r.id === e.entityId)
            const who = run && await whoDid(db, e.action === "APPROVE_PAYROLL" ? run.approvedById : run.paidById)
            told.set(e.id, !!who?.user)
        }
        const byId = new Map(runs.map(r => [r.id, r]))
        const none: Did = { payslips: 0, netMinor: 0, recovered: [], carried: [], advances: [], repaid: [], expenses: [], settlements: 0, days: 0, overtime: [] }
        const settlements = new Map<string, number>()
        for (const run of paid) settlements.set(run.id, await db.finalSettlement.count({ where: { payrollRunId: run.id, status: "PAID" } }))

        return entry => {
            const run = byId.get(entry.entityId)
            if (!run) return closed("GONE")
            const about = { seenAt: run.updatedAt.toISOString(), month: keyOf(run), name: run.company.name, nameAr: run.company.nameAr, told: told.get(entry.id) ?? false }
            if (entry.action === "MARK_PAYROLL_PAID") {
                const expenses = paidWith.get(run.id) ?? []
                const reason: RollbackClosed | null = run.status !== "PAID" || payment.get(run.id) !== entry.id ? "CHANGED"
                    : counted.has(run.id) ? "PAYROLL_SETTLED" : ratedSince(expenses) ? "RATED" : null
                return {
                    why: reason, row: { run, did: { ...none, expenses, settlements: settlements.get(run.id) ?? 0 } },
                    item: {
                        ...about, will: "MARK_PAYROLL_PAID", paidOn: run.paidAt && calendarDateStr(run.paidAt, run.company.timezone),
                        back: [...some("SETTLEMENTS_PAID", settlements.get(run.id) ?? 0), ...some("EXPENSES_PAID", expenses.length)],
                    },
                }
            }
            const d = did.get(run.id) ?? none
            const reason: RollbackClosed | null = run.status === "PAID" && approval.get(run.id) === entry.id ? "PAYROLL_PAID"
                : run.status !== "APPROVED" || approval.get(run.id) !== entry.id ? "CHANGED" : why.get(run.id) ?? null
            return {
                why: reason, row: { run, did: d },
                item: {
                    ...about, will: "APPROVE_PAYROLL", payslips: d.payslips, amount: toMajor(d.netMinor).toFixed(2),
                    back: [
                        ...some("PAYSLIPS", run.company.payslipsVisible ? d.payslips : 0),
                        ...some("INSTALLMENTS", d.advances.reduce((n, a) => n + a.to - a.number + 1, 0)),
                        ...some("DEBTS", d.recovered.length), ...some("DEBTS_LEFT", d.carried.length),
                        ...some("EXPENSES", d.expenses.length), ...some("SETTLEMENTS", d.settlements),
                        ...some("DAYS", d.days), ...some("OVERTIME", d.overtime.length),
                    ],
                },
            }
        }
    },
    // As approving takes them: the month's and the one after's, the salary advances and the debts, the expenses, then the
    // run. Whose advance opens again first, as asking for another holds them, and the tasks last, as rating one does.
    lock: async (tx, _entry, { run, did }) => {
        const after = nextMonth(run.year, run.month)
        await lockMonths(tx, run.companyId, [keyOf(run), monthKeyOf(after.year, after.month)])
        if (did.repaid.length > 0) await tx.$queryRaw`SELECT id FROM "User" WHERE id = ANY(${did.repaid}) ORDER BY id FOR NO KEY UPDATE`
        await tx.$queryRaw`SELECT id FROM "SalaryAdvance" WHERE id = ANY(${did.advances.map(a => a.id)}) ORDER BY id FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "Debt" WHERE id = ANY(${[...did.recovered.map(d => d.id), ...did.carried]}) ORDER BY id FOR UPDATE`
        await ExpensePayslipService.lock(tx, run.companyId)
        await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${run.id} FOR UPDATE`
        const tasks = tasksOf(did.expenses)
        if (tasks.length > 0) await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ANY(${tasks}) ORDER BY id FOR NO KEY UPDATE`
    },
    async undo(entry, { run, did }, rolledBack) {
        const { by: { tx } } = rolledBack
        if (entry.action === "MARK_PAYROLL_PAID") return undoPaid(run, did, rolledBack)
        // What each payslip said, before anything of it is undone: approving it again tells only those whose payslip changed.
        const payslipsBefore = await keepPayslips(tx, await tx.payslip.findMany({ where: { payrollRunId: run.id, excluded: false }, select: PAYSLIP_READ }), run)
        for (const d of did.recovered) await tx.debt.update({
            where: { id: d.id },
            data: { recoveredAmount: { decrement: new Prisma.Decimal(toMajor(d.minor)) }, status: "OUTSTANDING", settledAt: null },
        })
        if (did.carried.length > 0) await tx.debt.deleteMany({ where: { id: { in: did.carried } } })
        for (const a of did.advances) await tx.salaryAdvance.update({ where: { id: a.id }, data: { installmentsPaid: a.number - 1, repaidAt: null } })
        // Still for this month's payslip, which pays them when it's approved again.
        await expensesDueAgain(tx, did.expenses)
        await tx.finalSettlement.updateMany({ where: { payrollRunId: run.id, status: "APPROVED" }, data: { status: "PENDING", payrollRunId: null } })

        await tx.attendancePayrollEntry.deleteMany({ where: { payrollRunId: run.id } })
        // Open differences were from what it paid: the days themselves are worked out again below.
        await tx.attendanceDiscrepancy.deleteMany({ where: { payrollRunId: run.id, resolvedAt: null } })
        if (did.overtime.length > 0) await tx.overtimeApproval.deleteMany({ where: { id: { in: did.overtime } } })
        // Each to be worked out again whatever it holds: freezing cleared the mission allowance of whoever wasn't paid one.
        await tx.attendanceDay.updateMany({ where: { lockedByPayrollRunId: run.id }, data: { lockedByPayrollRunId: null, inputsHash: "" } })

        const { PayrollRunService } = await import("./payroll-run.service")
        const { from, to } = periodOf(run)
        // Its close stays its own where it isn't the setting's, or where a contract ended in the month was settled by it.
        const ownClose = run.periodEnd && (to !== closeDateOf(run.year, run.month, run.company.payrollCloseDay)
            || await PayrollRunService.settledIn(tx, run.companyId, run.year, run.month, run.company.timezone))
        await tx.payrollRun.update({
            where: { id: run.id },
            data: {
                status: "DRAFT", payslipsBefore, approvedAt: null, approvedById: null, attendanceIncluded: false,
                payrollDeductions: Prisma.DbNull, personDeductions: Prisma.DbNull, periodStart: null,
                ...(!ownClose && { periodEnd: null }), ...(!run.paydayChanged && { payday: null }),
            },
        })
        await AuditLogService.log("ROLL_BACK", "PAYROLL", run.id, {
            ...rolledBack.by, ...changesOf({ payrollStatus: run.status }, { payrollStatus: "DRAFT" }),
            details: { companyId: run.companyId, ...aboutOf(entry.action, run, rolledBack.reason) },
        })
        await tell(rolledBack, run.approvedById, "notice_payroll_approval_rolled_back", run)
        return async () => {
            const { recomputeAfter } = await import("./attendance-recompute")
            await recomputeAfter(run.companyId, from)
        }
    },
}

/** Attendance settled by hand for the month since, or too old for its days to be worked out again. */
async function attendanceSince(db: Db, run: Run): Promise<RollbackClosed | null> {
    if (await db.attendanceDiscrepancy.count({ where: { payrollRunId: run.id, resolvedAt: { not: null } } }) > 0) return "PAYROLL_DIFFERENCE"
    const { AttendancePunchRetentionService } = await import("./attendance-punch-retention.service")
    return await AttendancePunchRetentionService.mayBeGone(db, run.companyId, periodOf(run).from.slice(0, 7), calendarDateStr(new Date(), run.company.timezone)) ? "PAYROLL_SCANS" : null
}

/** The tasks these are costs of, in one order. */
const tasksOf = (expenses: readonly PaidExpense[]) => [...new Set(expenses.flatMap(e => e.taskCost?.taskId ?? []))].sort()

/** These are approved and due again, and each task's share with them: held since before it was read whether any was rated. */
async function expensesDueAgain(tx: Prisma.TransactionClient, expenses: readonly PaidExpense[]) {
    if (expenses.length === 0) return
    const { count } = await tx.expense.updateMany({ where: { id: { in: expenses.map(e => e.id) }, status: "PAID" }, data: { status: "APPROVED", paidAt: null, paidById: null } })
    if (count !== expenses.length) throw new Error("ROLLBACK_CHANGED")
    const shares = new Map(expenses.flatMap(e => (e.taskCost ? [[`${e.taskCost.taskId}:${e.userId}`, { taskId: e.taskCost.taskId, userId: e.userId }] as const] : [])))
    for (const { taskId, userId } of shares.values()) {
        // Read again for each: two people's shares of one task are on the one row.
        const task = await tx.task.findUnique({ where: { id: taskId }, select: TASK.select.task.select })
        if (task) await shareDueAgain(tx, taskId, task, userId)
    }
}

async function undoPaid(run: Run, did: Did, rolledBack: RolledBackBy) {
    const { by: { tx } } = rolledBack
    await expensesDueAgain(tx, did.expenses)
    await tx.finalSettlement.updateMany({ where: { payrollRunId: run.id, status: "PAID" }, data: { status: "APPROVED" } })
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: "APPROVED", paidAt: null, paidById: null } })
    await AuditLogService.log("ROLL_BACK", "PAYROLL", run.id, {
        ...rolledBack.by, ...changesOf({ payrollStatus: run.status }, { payrollStatus: "APPROVED" }),
        details: { companyId: run.companyId, ...aboutOf("MARK_PAYROLL_PAID", run, rolledBack.reason) },
    })
    await tell(rolledBack, run.paidById, "notice_payroll_paid_rolled_back", run)
}

/** What a rollback's entry says of the month: which, and the act and the reason. */
const aboutOf = (rolledBack: string, { year, month }: Run, reason: string) => ({ year, month, rolledBack, reason })
