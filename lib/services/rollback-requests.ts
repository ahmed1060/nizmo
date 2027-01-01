import type { Prisma } from "@prisma/client"
import { changesOf } from "@/lib/audit-changes"
import { stillLeft } from "@/lib/day-off-carry"
import { creditCovers } from "@/lib/day-off-credit"
import { countedDates } from "@/lib/day-off-months"
import { nameInArabic, personName } from "@/lib/names"
import type { RollbackClosed } from "@/lib/rollback"
import { payrollMonthKey, payrollMonthOfKey } from "@/lib/salary-advance"
import { lockedMonths, lockPersonDates } from "./attendance-lock"
import { AuditLogService } from "./audit-log.service"
import { leftCompany } from "./rollback-custody"
import { closed, dayOf, detailsOf, itemsOf, standingLatest, type Db, type Entry, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back what was decided on a leave request or a salary advance, a
 * salary advance's change since, and a debt written off (LATER_CHANGES_PLAN.md
 * §7.66), while no payroll has counted it.
 */

const PERSON = { companyId: true, status: true, dayOffCredit: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>
const namesOf = (person: Person) => ({ name: personName(person, "en"), nameAr: nameInArabic(person) })

const LEAVE = { id: true, userId: true, status: true, date: true, endDate: true, daysDeducted: true, deductionType: true, rejectionReason: true, updatedAt: true, user: { select: PERSON } } as const
type Leave = Prisma.DayOffRequestGetPayload<{ select: typeof LEAVE }>
type LeaveAction = "APPROVE_DAY_OFF_REQUEST" | "REJECT_DAY_OFF_REQUEST" | "REEVALUATE_DAY_OFF_REQUEST"

/** Which of these a payroll or a final settlement has counted: one of their days is in a month that's paid, or was deducted in one, or a settlement reached them. */
async function countedLeave(db: Db, leave: Leave[]): Promise<Set<string>> {
    const counted = new Set<string>()
    if (leave.length === 0) return counted
    const { PayrollPeriodService } = await import("./payroll-period.service")
    const [deducted, settlements] = await Promise.all([
        db.salaryAdjustment.findMany({ where: { source: "DAY_OFF", sourceId: { in: leave.map(l => l.id) }, status: "ACTIVE", amount: { gt: 0 } }, select: { sourceId: true, year: true, month: true } }),
        db.finalSettlement.findMany({ where: { userId: { in: [...new Set(leave.map(l => l.userId))] } }, select: { userId: true, lastWorkingDay: true } }),
    ])
    for (const l of leave) if (settlements.some(s => s.userId === l.userId && s.lastWorkingDay >= l.date)) counted.add(l.id)
    for (const companyId of new Set(leave.flatMap(l => l.user.companyId ?? []))) {
        const theirs = leave.filter(l => l.user.companyId === companyId)
        const datesOf = new Map(theirs.map(l => [l.id, countedDates(dayOf(l.date), l.endDate && dayOf(l.endDate))]))
        const monthOf = await PayrollPeriodService.payrollMonthsOf(db, companyId, [...new Set([...datesOf.values()].flat())])
        const monthsOf = new Map(theirs.map(l => [l.id, [
            ...datesOf.get(l.id)!.flatMap(date => monthOf.get(date) ?? []),
            ...deducted.filter(d => d.sourceId === l.id).map(d => payrollMonthKey(d)),
        ]]))
        const paid = await lockedMonths(db as Prisma.TransactionClient, companyId, [...monthsOf.values()].flat())
        for (const [id, months] of monthsOf) if (months.some(m => paid.has(m))) counted.add(id)
    }
    return counted
}

/** Which of these rejected ones are on days they've other leave or a mission for since, waiting or approved: asking for them is refused, so neither comes back. */
async function overlapped(db: Db, rejected: Leave[]): Promise<Set<string>> {
    if (rejected.length === 0) return new Set()
    const userId = { in: [...new Set(rejected.map(l => l.userId))] }, status = { in: ["PENDING", "APPROVED"] as ("PENDING" | "APPROVED")[] }
    const [leave, missions] = await Promise.all([
        db.dayOffRequest.findMany({ where: { userId, status }, select: { userId: true, date: true, endDate: true } }),
        db.missionRequest.findMany({ where: { userId, status }, select: { userId: true, startDate: true, endDate: true } }),
    ])
    const taken = [...leave.map(l => ({ userId: l.userId, from: l.date, to: l.endDate ?? l.date })), ...missions.map(m => ({ userId: m.userId, from: m.startDate, to: m.endDate }))]
    return new Set(rejected.filter(r => taken.some(t => t.userId === r.userId && t.from <= (r.endDate ?? r.date) && t.to >= r.date)).map(r => r.id))
}

/** The days a re-evaluation changed, from and to. */
const daysChanged = (entry: Pick<Entry, "details">): { from: number; to: number } | null => {
    const { oldDays, newDays } = detailsOf(entry)
    return typeof oldDays === "number" && typeof newDays === "number" ? { from: oldDays, to: newDays } : null
}

/** Which of these came before their person's balance was renewed for a new year: what it took or gave back was the old one's. */
async function beforeRenewal(db: Db, entries: Entry[], leave: Leave[]): Promise<Set<string>> {
    const userOf = new Map(leave.filter(l => l.deductionType !== "SALARY").map(l => [l.id, l.userId])), those = entries.filter(e => userOf.has(e.entityId))
    if (those.length === 0) return new Set()
    const [made, renewed] = await Promise.all([
        db.auditLog.findMany({ where: { id: { in: those.map(e => e.id) } }, select: { id: true, entityId: true, createdAt: true } }),
        db.auditLog.findMany({ where: { entityId: { in: [...new Set(userOf.values())] }, action: { in: ["SYSTEM_DAY_OFF_RESET"] } }, select: { entityId: true, createdAt: true } }),
    ])
    return new Set(made.filter(e => renewed.some(r => r.entityId === userOf.get(e.entityId) && r.createdAt > e.createdAt)).map(e => e.id))
}

/** What leave took out of salary, set to these days. Refused as a month that's paid where one took it, or a settlement did. */
async function deductFromSalary(tx: Prisma.TransactionClient, leave: Leave, days: number) {
    const { changeLeaveDeduction } = await import("./day-off-salary")
    await changeLeaveDeduction(tx, leave, days).catch((e: Error) => {
        throw e.message === "MONTH_CLOSED" || e.message === "LEAVE_SETTLED" ? new Error("ROLLBACK_MONTH_PAID") : e
    })
}

/** A decision on leave goes back to waiting for one, and a re-evaluation to the days before it, with what they took put back. */
export const LEAVES: RollbackKind<Leave> = {
    actions: ["APPROVE_DAY_OFF_REQUEST", "REJECT_DAY_OFF_REQUEST", "REEVALUATE_DAY_OFF_REQUEST"],
    offered: entry => entry.action !== "REEVALUATE_DAY_OFF_REQUEST" || !!daysChanged(entry),
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest] = await Promise.all([
            db.dayOffRequest.findMany({ where: { id: { in: ids } }, select: LEAVE }),
            standingLatest(db, ids, ["APPROVE_DAY_OFF_REQUEST", "REJECT_DAY_OFF_REQUEST", "REEVALUATE_DAY_OFF_REQUEST"]),
        ])
        const approved = rows.filter(r => r.status === "APPROVED")
        const [counted, taken, old, closedYears] = await Promise.all([
            countedLeave(db, approved), overlapped(db, rows.filter(r => r.status === "REJECTED")), beforeRenewal(db, entries, approved),
            db.dayOffCreditSnapshot.findMany({ where: { userId: { in: [...new Set(approved.map(r => r.userId))] } }, select: { userId: true, year: true, remainingCredit: true, carriedDays: true } }),
        ])
        /** Whether each year the days would come out of again has them left, its own or this year's (Codex on PR 672). */
        const covers = (row: Leave, from: number, to: number) => {
            const closed = new Map(closedYears.filter(s => s.userId === row.userId).map(s => [s.year, stillLeft(s)]))
            return creditCovers(row, from, to, { balance: Number(row.user.dayOffCredit), closed })
        }
        const byId = new Map(rows.map(r => [r.id, r]))
        return entry => {
            const row = byId.get(entry.entityId), action = entry.action as LeaveAction
            if (!row) return closed("GONE")
            const days = Number(row.daysDeducted ?? 0), changed = action === "REEVALUATE_DAY_OFF_REQUEST" ? daysChanged(entry) : null
            const why: RollbackClosed | null = row.status !== (action === "REJECT_DAY_OFF_REQUEST" ? "REJECTED" : "APPROVED") || latest.get(row.id) !== entry.id || (changed && changed.to !== days) ? "CHANGED"
                : ["ARCHIVED", "DELETED"].includes(row.user.status) ? "LEFT"
                    : taken.has(row.id) ? "OVERLAPS" : counted.has(row.id) ? "MONTH_PAID"
                        : old.has(entry.id) && days !== (changed?.from ?? 0) ? "CREDIT_RENEWED"
                            : changed && row.deductionType !== "SALARY" && !covers(row, changed.to, changed.from) ? "NO_CREDIT" : null
            return {
                row, why,
                item: {
                    seenAt: row.updatedAt.toISOString(), will: action, date: dayOf(row.date), dateTo: row.endDate && dayOf(row.endDate),
                    ...(changed ? { days: changed.from } : days > 0 && { days }), ...namesOf(row.user),
                },
            }
        }
    },
    // Their dates, as asking for leave or a mission takes them, then the months, as payroll does, then the request,
    // then the person, whose balance the yearly renewal changes holding only them (Codex on PR 600).
    lock: async (tx, _entry, row) => {
        await lockPersonDates(tx, row.userId)
        const { holdLeaveMonths } = await import("./day-off-salary")
        await holdLeaveMonths(tx, row)
        await tx.$queryRaw`SELECT id FROM "DayOffRequest" WHERE id = ${row.id} FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${row.userId} FOR NO KEY UPDATE`
    },
    async undo(entry, row, { by, reason }) {
        const { tx } = by, days = Number(row.daysDeducted ?? 0), changed = entry.action === "REEVALUATE_DAY_OFF_REQUEST" ? daysChanged(entry) : null
        const next = changed ? { status: row.status, daysDeducted: changed.from, deductionType: row.deductionType } : { status: "PENDING", daysDeducted: 0, deductionType: "CREDIT" }
        const { count } = await tx.dayOffRequest.updateMany({
            where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
            data: { ...next, rejectionReason: null },
        })
        if (count === 0) throw new Error("ROLLBACK_CHANGED")
        if (row.status === "APPROVED" && next.daysDeducted !== days) {
            if (row.deductionType === "SALARY") await deductFromSalary(tx, row, next.daysDeducted)
            else {
                // Each day back to the year it's in, or out of it again (LATER_CHANGES_PLAN.md §7.81).
                const { moveCredit } = await import("./day-off-credit.service")
                if (!await moveCredit(tx, row, days, next.daysDeducted)) throw new Error("ROLLBACK_NO_CREDIT")
            }
        }
        await AuditLogService.log("ROLL_BACK", "DAY_OFF_REQUEST", row.id, {
            ...by, ...changesOf({ status: row.status, daysDeducted: days, rejectionReason: row.rejectionReason }, { status: next.status, daysDeducted: next.daysDeducted, rejectionReason: null }),
            details: { companyId: row.user.companyId, userId: row.userId, deductionType: row.deductionType, rolledBack: entry.action, reason },
        })
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notify(row.userId, "DAY_OFF_RESULT",
            { key: changed ? "notice_dayoff_change_rolled_back" : "notice_dayoff_rolled_back", params: { date: { date: row.date.toISOString() } } }, row.id, tx)
        // Approved leave was days off, not absences.
        const { companyId } = row.user
        if (companyId && entry.action === "APPROVE_DAY_OFF_REQUEST") return async () => {
            const { recomputeAfter } = await import("./attendance-recompute")
            await recomputeAfter(companyId, dayOf(row.date), [row.userId])
        }
    },
}

const ADVANCE = {
    id: true, companyId: true, userId: true, status: true, amount: true, months: true, firstYear: true, firstMonth: true, askedMonths: true, askedFirstYear: true, askedFirstMonth: true,
    installmentsPaid: true, repaidAt: true, settleBy: true, settledFrom: true, movedYear: true, movedMonth: true, atEnd: true, createdAt: true, updatedAt: true, user: { select: PERSON },
} as const
type Advance = Prisma.SalaryAdvanceGetPayload<{ select: typeof ADVANCE }>
type AdvanceAction = "APPROVE_SALARY_ADVANCE" | "REJECT_SALARY_ADVANCE" | "SETTLE_SALARY_ADVANCE" | "MOVE_SALARY_ADVANCE_INSTALLMENT"

/** The month an installment was moved from and to, "2026-12", and which it was. */
const moveOf = (entry: Pick<Entry, "details">) => {
    const { nextInstallment, installment } = detailsOf(entry)
    const { from, to } = (nextInstallment && typeof nextInstallment === "object" ? nextInstallment : {}) as { from?: unknown; to?: unknown }
    const back = typeof from === "string" ? payrollMonthOfKey(from) : null
    return back && typeof to === "string" && typeof installment === "number" ? { from: back, to, installment } : null
}

/** Why a salary advance's act can't be undone, but for later ones and whoever's it is, or null where it can. */
export function advanceClosed(entry: Pick<Entry, "action" | "details">, row: Pick<Advance, "status" | "installmentsPaid" | "repaidAt" | "settleBy" | "movedYear" | "movedMonth" | "atEnd">): RollbackClosed | null {
    const action = entry.action as AdvanceAction
    if (action === "REJECT_SALARY_ADVANCE") return row.status === "REJECTED" ? null : "CHANGED"
    if (row.status !== "APPROVED" || row.atEnd) return "CHANGED"
    if (action === "SETTLE_SALARY_ADVANCE") {
        if (!row.settleBy || row.settleBy !== detailsOf(entry).settledBy) return "CHANGED"
        return row.settleBy === "PAYROLL" && row.repaidAt ? "INSTALLMENT_TAKEN" : null
    }
    if (row.settleBy) return "CHANGED"
    if (action === "APPROVE_SALARY_ADVANCE") return row.installmentsPaid > 0 ? "INSTALLMENT_TAKEN" : null
    const move = moveOf(entry)
    if (!move || row.movedYear === null || row.movedMonth === null || payrollMonthKey({ year: row.movedYear, month: row.movedMonth }) !== move.to) return "CHANGED"
    return row.installmentsPaid !== move.installment - 1 ? "INSTALLMENT_TAKEN" : null
}

/** Whoever of these people has a salary advance open, where their company lets each have one: asking for another is refused, so one rejected, or settled early, isn't open again beside it. */
export async function openAdvances(db: Db, over: readonly { companyId: string; userId: string }[]): Promise<{ userId: string }[]> {
    if (over.length === 0) return []
    const one = await db.company.findMany({ where: { id: { in: [...new Set(over.map(r => r.companyId))] }, salaryAdvanceOneOpen: true }, select: { id: true } })
    if (one.length === 0) return []
    return db.salaryAdvance.findMany({
        where: { companyId: { in: one.map(c => c.id) }, userId: { in: [...new Set(over.map(r => r.userId))] }, status: { in: ["PENDING", "APPROVED"] }, repaidAt: null }, select: { userId: true },
    })
}

/** A salary advance decided waits for a decision again, as it was asked; one settled early or with an installment moved is paid back as before. */
export const SALARY_ADVANCES: RollbackKind<Advance> = {
    actions: ["APPROVE_SALARY_ADVANCE", "REJECT_SALARY_ADVANCE", "SETTLE_SALARY_ADVANCE", "MOVE_SALARY_ADVANCE_INSTALLMENT"],
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest] = await Promise.all([
            db.salaryAdvance.findMany({ where: { id: { in: ids } }, select: ADVANCE }),
            standingLatest(db, ids, ["APPROVE_SALARY_ADVANCE", "REJECT_SALARY_ADVANCE", "SETTLE_SALARY_ADVANCE", "MOVE_SALARY_ADVANCE_INSTALLMENT"]),
        ])
        const isOver = (r: Advance) => r.status === "REJECTED" || r.repaidAt !== null
        const byId = new Map(rows.map(r => [r.id, r])), open = await openAdvances(db, rows.filter(isOver))
        return entry => {
            const row = byId.get(entry.entityId)
            if (!row) return closed("GONE")
            return {
                row, why: latest.get(row.id) !== entry.id ? "CHANGED" : leftCompany(row.user, row.companyId) ? "LEFT"
                    : advanceClosed(entry, row) ?? (isOver(row) && open.some(a => a.userId === row.userId) ? "ADVANCE_OPEN" : null),
                item: { seenAt: row.updatedAt.toISOString(), will: entry.action as AdvanceAction, amount: row.amount.toFixed(2), date: dayOf(row.createdAt), ...namesOf(row.user) },
            }
        }
    },
    // As deciding and managing one hold them.
    lock: async (tx, _entry, row) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${row.userId} FOR NO KEY UPDATE`
        await tx.$queryRaw`SELECT id FROM "SalaryAdvance" WHERE id = ${row.id} FOR UPDATE`
    },
    async undo(entry, row, { by, reason }) {
        const action = entry.action as AdvanceAction, move = moveOf(entry)
        const received = row.settleBy !== null && row.settleBy !== "PAYROLL"
        const decided = action === "APPROVE_SALARY_ADVANCE" || action === "REJECT_SALARY_ADVANCE"
        const data: Prisma.SalaryAdvanceUncheckedUpdateManyInput = decided ? {
            status: "PENDING", decidedAt: null, decidedById: null, payMethod: null, rejectionReason: null,
            months: row.askedMonths ?? row.months, firstYear: row.askedFirstYear ?? row.firstYear, firstMonth: row.askedFirstMonth ?? row.firstMonth,
            // An installment moved and moved back leaves its month here, which would come before a new approval's own (Codex on PR 600).
            movedYear: null, movedMonth: null,
        } : action === "SETTLE_SALARY_ADVANCE" ? {
            settleBy: null, settledAt: null, settledFrom: null,
            ...(received && { installmentsPaid: row.settledFrom! - 1, repaidAt: null }),
        } : { movedYear: move!.from.year, movedMonth: move!.from.month }
        const { count } = await by.tx.salaryAdvance.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data })
        if (count === 0) throw new Error("ROLLBACK_CHANGED")
        await AuditLogService.log("ROLL_BACK", "SALARY_ADVANCE", row.id, {
            ...by,
            ...(decided ? changesOf({ status: row.status }, { status: "PENDING" })
                : action === "SETTLE_SALARY_ADVANCE" ? changesOf({ settledBy: row.settleBy }, { settledBy: null })
                    : changesOf({ nextInstallment: move!.to }, { nextInstallment: payrollMonthKey(move!.from) })),
            details: { companyId: row.companyId, userId: row.userId, amount: row.amount.toFixed(2), rolledBack: entry.action, reason },
        })
        const { NotificationService } = await import("./notification.service")
        await NotificationService.notify(row.userId, decided ? "SALARY_ADVANCE_RESULT" : "SALARY_ADVANCE_MANAGED",
            { key: decided ? "notice_salary_advance_rolled_back" : "notice_salary_advance_change_rolled_back" }, row.id, by.tx)
    },
}

const DEBT = { id: true, companyId: true, userId: true, amount: true, recoveredAmount: true, status: true, reason: true, updatedAt: true, user: { select: PERSON } } as const
type Debt = Prisma.DebtGetPayload<{ select: typeof DEBT }>

/** A debt written off is owed again, with what was left of it. */
export const DEBTS: RollbackKind<Debt> = {
    actions: ["WAIVE_DEBT"],
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest] = await Promise.all([db.debt.findMany({ where: { id: { in: ids } }, select: DEBT }), standingLatest(db, ids, ["WAIVE_DEBT"])])
        const byId = new Map(rows.map(r => [r.id, r]))
        return entry => {
            const row = byId.get(entry.entityId)
            if (!row) return closed("GONE")
            return {
                row, why: row.status === "WAIVED" && latest.get(row.id) === entry.id ? null : "CHANGED",
                item: { seenAt: row.updatedAt.toISOString(), will: "WAIVE_DEBT", purpose: row.reason, amount: (Number(row.amount) - Number(row.recoveredAmount)).toFixed(2), ...namesOf(row.user) },
            }
        }
    },
    lock: async (tx, _entry, row) => { await tx.$queryRaw`SELECT id FROM "Debt" WHERE id = ${row.id} FOR UPDATE` },
    async undo(entry, row, { by, reason }) {
        // Why it arose, which writing it off replaced; not kept on one from before the log had it.
        const { originalReason } = detailsOf(entry)
        const { count } = await by.tx.debt.updateMany({
            where: { id: row.id, status: "WAIVED", updatedAt: row.updatedAt },
            data: { status: "OUTSTANDING", settledAt: null, reason: typeof originalReason === "string" ? originalReason : null },
        })
        if (count === 0) throw new Error("ROLLBACK_CHANGED")
        await AuditLogService.log("ROLL_BACK", "DEBT", row.id, {
            ...by, ...changesOf({ status: "WAIVED" }, { status: "OUTSTANDING" }),
            details: { companyId: row.companyId, userId: row.userId, amount: (Number(row.amount) - Number(row.recoveredAmount)).toFixed(2), rolledBack: entry.action, reason },
        })
    },
}
