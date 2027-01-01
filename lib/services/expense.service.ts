import { assertConfiguredReimbursementMethods } from "./reimbursement-methods"
import { automaticReimbursementMethod, manualReimbursementMethods } from "@/lib/reimbursement-methods"
import type { PayBackWay } from "@/lib/expenses"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { calendarDateStr, startOfMonthIn } from "@/lib/time"
import { can, grantFor } from "@/lib/permissions/can"
import { seenAt } from "@/lib/permissions/home"
import { holdersOf } from "@/lib/permissions/holders"
import { personName } from "@/lib/names"
import { firstNameParam } from "@/lib/notice-names"
import type { Locale } from "@/lib/translations"
import {
    EXPENSE_PAGE, EXPENSE_STATUSES, amountOf, custodyPartOf, dateAllowed, detailsOf, mayChange, purposeOf, reasonOf, receiptNeeded,
    type ExpensePage, type ExpenseTotal, type OwnTaskCostPage,
} from "@/lib/expenses"
import { filterTimeZone, periodIn } from "./filter-zone"
import { ListService } from "./list.service"
import { expenseNamed } from "@/lib/saved-lists"
import { statementPeriod } from "@/lib/client-statement"
import { toMinor } from "@/lib/payroll"
import { EXPENSE_STATEMENT_LIMIT, expenseStatementGroups, type ExpenseStatement } from "@/lib/expense-statement"
import { checkReceipts, receiptTaken, removeReceipts } from "./cost-receipts"
import { AuditLogService } from "./audit-log.service"
import { changesOf } from "@/lib/audit-changes"
import { assertStepUp } from "@/lib/step-up"
import { CashAdvanceService } from "./cash-advance.service"
import { companyHasModule } from "./company-package"
import { PayrollPeriodService } from "./payroll-period.service"
import { payrollMonthOfKey } from "@/lib/salary-advance"
import { leftPayroll, payslipMonthFor, type PayrollMonthOf } from "@/lib/expense-payslip"
import { ownerIn } from "@/lib/owners"
import { mayDeleteWaitingCosts } from "@/lib/waiting-costs"
import { LOCK_WAIT } from "./attendance-lock"

/**
 * A cost with no task (LATER_CHANGES_PLAN.md §7.25, step 25a; DESIGN.md
 * §5.5, Expenses): money someone spent of their own for the company, to be
 * paid back. Adding one's own (Add own expenses), or one for someone else
 * (Pay expenses); changing or deleting it while it waits, by whoever added
 * it, and deleting anyone's then with Delete before approval (§7.66);
 * approving or rejecting it once, as far as Approve expenses
 * reaches, one's own included; paying it back, in cash or from custody
 * (25b-1); and the lists.
 * Each is checked here by the rules the screen shows (lib/expenses.ts).
 */

/** Whoever acts: as the session has them. */
export type ExpenseActor = { user: { id: string; role: string | null | undefined; companyId?: string | null; grants?: string | null; name?: string | null } }

/** What Add cost and changing send. */
export type ExpenseDraft = { amount: unknown; spentOn: unknown; purpose: unknown; nameEntryId?: unknown; details?: unknown; receiptUrl?: unknown; forUserId?: unknown }

type Db = Prisma.TransactionClient | typeof prisma

const isSuperAdmin = (actor: ExpenseActor) => actor.user.role === "SUPER_ADMIN"

/** The id kept as who did it: a company person's, or none for the Super Admin, who is no User. */
const personId = (actor: ExpenseActor) => (isSuperAdmin(actor) ? null : actor.user.id)

/** Who's in the audit log as having done it. */
const auditActor = (actor: ExpenseActor) => (isSuperAdmin(actor) ? { superAdminId: actor.user.id } : { userId: actor.user.id })

const NAME = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const

/** The day one was spent, as it's kept: "2026-12-20". */
const dayOf = (spentOn: Date) => spentOn.toISOString().slice(0, 10)

/** Whether it's theirs to delete before it's decided: whoever added it, or whoever may delete others' in its company (§7.66). */
const mayRemove = (actor: ExpenseActor, expense: { companyId: string; addedById: string | null }) =>
    (!!expense.addedById && expense.addedById === personId(actor))
    || (mayDeleteWaitingCosts(actor.user) && (isSuperAdmin(actor) || actor.user.companyId === expense.companyId))

/**
 * What's typed, checked as the screen checks it; refused with the field's
 * code. Its cost name is named as a task cost's is (the owner's choice on PR
 * 460): the saved name it was picked as; else the saved name it's typed as,
 * capitals and the spaces around it aside, in the list's words, so reports
 * count it, whether or not the company keeps cost names to its list; else,
 * where it does, refused. `current` is the name it has, kept though archived
 * since.
 */
export async function checkExpenseFields(draft: ExpenseDraft, companyId: string, db: Db, current?: string | null) {
    const amount = amountOf(draft.amount)
    if ("error" in amount) throw new Error(amount.error)
    const today = calendarDateStr(new Date(), await filterTimeZone(companyId, db))
    if (!dateAllowed(draft.spentOn, today)) throw new Error("EXPENSE_DATE_INVALID")
    let purpose = purposeOf(draft.purpose)
    if (!purpose) throw new Error("EXPENSE_PURPOSE_INVALID")
    const details = detailsOf(draft.details)
    if (details === undefined) throw new Error("EXPENSE_DETAILS_INVALID")
    const receiptUrl = typeof draft.receiptUrl === "string" && draft.receiptUrl.trim() ? draft.receiptUrl.trim() : null
    const company = await db.company.findUnique({ where: { id: companyId }, select: { receiptsAsked: true, receiptFrom: true, costNamesFromListOnly: true } })
    if (!company) throw new Error("EXPENSE_PERSON_NOT_FOUND")
    if (!receiptUrl && receiptNeeded({ receiptsAsked: company.receiptsAsked, receiptFrom: Number(company.receiptFrom) }, amount.amount)) throw new Error("EXPENSE_RECEIPT_NEEDED")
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
    return { amount: amount.amount, spentOn: draft.spentOn as string, purpose, nameEntryId, details, receiptUrl }
}

/** The day kept for a DATE column. */
const asDay = (day: string) => new Date(`${day}T00:00:00Z`)

/**
 * Why one couldn't be paid back: gone, paid, added to a payslip already (as
 * good as paid, by its payroll), changed meanwhile, or not approved.
 */
function whyNotPayable(now: { status: string; payWay?: string | null } | null): string {
    if (!now) return "EXPENSE_NOT_FOUND"
    if (now.status === "PAID" || (now.status === "APPROVED" && now.payWay)) return "EXPENSE_ALREADY_PAID"
    return now.status === "APPROVED" ? "EXPENSE_CHANGED" : "EXPENSE_NOT_APPROVED"
}

/** Approved in a period, paid back since or not. */
const approvedWithin = (period: { gte: Date; lt: Date }): Prisma.ExpenseWhereInput => ({ status: { in: ["APPROVED", "PAID"] }, decidedAt: period })

export class ExpenseService {
    /**
     * Adds one, waiting for approval: one's own, with Add own expenses (or
     * Pay expenses, which is also adding one); or one for someone of the
     * company with Pay expenses, who's told. Whoever may approve it is told,
     * whoever added it left out.
     */
    static async add(actor: ExpenseActor, draft: ExpenseDraft): Promise<{ id: string }> {
        const forSomeone = typeof draft.forUserId === "string" && draft.forUserId && draft.forUserId !== actor.user.id ? draft.forUserId : null
        let person: { id: string; companyId: string; teamLeaderId: string | null; firstName: string; firstNameAr: string | null }
        if (forSomeone) {
            if (!can(actor.user, "expenses.pay")) throw new Error("FORBIDDEN")
            const found = await prisma.user.findUnique({ where: { id: forSomeone }, select: { id: true, companyId: true, teamLeaderId: true, firstName: true, firstNameAr: true } })
            if (!found?.companyId || !can(actor.user, "expenses.pay", { companyId: found.companyId, userId: found.id, teamLeaderId: found.teamLeaderId })) throw new Error("EXPENSE_PERSON_NOT_FOUND")
            person = { ...found, companyId: found.companyId }
        } else {
            if (isSuperAdmin(actor) || !actor.user.companyId) throw new Error("FORBIDDEN")
            const own = { companyId: actor.user.companyId, userId: actor.user.id }
            if (!can(actor.user, "expenses.add_own", own) && !can(actor.user, "expenses.pay", own)) throw new Error("FORBIDDEN")
            const found = await prisma.user.findUnique({ where: { id: actor.user.id }, select: { id: true, companyId: true, teamLeaderId: true, firstName: true, firstNameAr: true } })
            if (!found || found.companyId !== actor.user.companyId) throw new Error("FORBIDDEN")
            person = { ...found, companyId: found.companyId }
        }

        const draftChecked = await checkExpenseFields(draft, person.companyId, prisma)
        // A photo taken here for this company's receipts, asked of storage before anything is held.
        if (draftChecked.receiptUrl) await checkReceipts([draftChecked.receiptUrl], person.companyId, isSuperAdmin(actor))

        return prisma.$transaction(async tx => {
            if (await receiptTaken(tx, draftChecked.receiptUrl ? [draftChecked.receiptUrl] : [], person.companyId)) throw new Error("COST_RECEIPT_INVALID")
            const { ExpensePayslipService } = await import("./expense-payslip.service")
            await ExpensePayslipService.lock(tx, person.companyId)
            const addedById = personId(actor)
            const row = await tx.expense.create({
                data: {
                    companyId: person.companyId, userId: person.id, addedById,
                    amount: new Prisma.Decimal(draftChecked.amount.toFixed(2)), spentOn: asDay(draftChecked.spentOn),
                    purpose: draftChecked.purpose, nameEntryId: draftChecked.nameEntryId, details: draftChecked.details, receiptUrl: draftChecked.receiptUrl,
                },
                select: { id: true },
            }).catch((e: { code?: string }) => {
                // A receipt on another expense already is that one's (receiptUrl is unique).
                throw e?.code === "P2002" ? new Error("COST_RECEIPT_INVALID") : e
            })
            await AuditLogService.log("ADD_EXPENSE", "EXPENSE", row.id, {
                tx, ...auditActor(actor),
                details: { companyId: person.companyId, forUserId: person.id, amount: draftChecked.amount.toFixed(2), date: draftChecked.spentOn, purpose: draftChecked.purpose, details: draftChecked.details, hasAttachment: !!draftChecked.receiptUrl },
            })

            const { NotificationService } = await import("./notification.service")
            const leftOut = [person.id, ...(addedById ? [addedById] : [])]
            if (forSomeone) {
                const adder = addedById ? await tx.user.findUnique({ where: { id: addedById }, select: { firstName: true, firstNameAr: true } }) : null
                await NotificationService.notify(person.id, "EXPENSE_ADDED", { key: "notice_expense_added", params: { name: firstNameParam(adder) || (actor.user.name ?? "") } }, row.id, tx)
            }
            const approvers = await this.approversOf(tx, person, leftOut)
            await NotificationService.notifyMany(approvers, "EXPENSE_SENT", { key: "notice_expense_sent", params: { name: firstNameParam(person) } }, row.id, tx)
            return row
        }, LOCK_WAIT)
    }

    /**
     * Whoever may approve this person's: the company's holders of Approve
     * expenses or Pay expenses for the whole company, and their Team Leader
     * where they hold it for their team. Never the Super Admin, who's told of
     * no company's work.
     */
    private static async approversOf(db: Db, person: { companyId: string; teamLeaderId: string | null }, leftOut: string[]): Promise<string[]> {
        const rows = await db.user.findMany({
            where: {
                companyId: person.companyId, id: { notIn: leftOut },
                OR: [
                    holdersOf("expenses.approve", "COMPANY"),
                    holdersOf("expenses.pay", "COMPANY"),
                    ...(person.teamLeaderId ? [{ id: person.teamLeaderId, ...holdersOf("expenses.approve", "TEAM") }] : []),
                ],
            },
            select: { id: true },
        })
        return rows.map(r => r.id)
    }

    /** The expense, for whoever added it, while it may be theirs to change; not found to anyone else. */
    private static async ownWaiting(db: Db, id: string, actor: ExpenseActor) {
        const r = await db.expense.findFirst({ where: { id, taskCostId: null }, select: { id: true, companyId: true, userId: true, addedById: true, status: true, receiptUrl: true, amount: true, spentOn: true, purpose: true, details: true, updatedAt: true, nameEntryId: true } })
        if (!r || !r.addedById || r.addedById !== personId(actor)) throw new Error("EXPENSE_NOT_FOUND")
        if (!mayChange({ status: r.status, addedById: r.addedById }, actor.user.id)) throw new Error("EXPENSE_ALREADY_DECIDED")
        return r
    }

    /**
     * Changes one while it waits, by whoever added it, checked as adding is.
     * Who it's for stays. As it was read, and as Change showed it (`seenAt`,
     * its last change): one changed meanwhile, in another window, is refused,
     * so neither change undoes the other's receipt (Codex on PR 460).
     */
    static async change(id: string, actor: ExpenseActor, draft: ExpenseDraft, seenAt?: string | null): Promise<void> {
        const before = await this.ownWaiting(prisma, id, actor)
        const seen = seenAt ? new Date(seenAt) : null
        if (seen && !Number.isNaN(seen.getTime()) && seen.getTime() !== before.updatedAt.getTime()) throw new Error("EXPENSE_CHANGED")
        const next = await checkExpenseFields(draft, before.companyId, prisma, before.nameEntryId)
        const newReceipt = next.receiptUrl && next.receiptUrl !== before.receiptUrl ? next.receiptUrl : null
        if (newReceipt) await checkReceipts([newReceipt], before.companyId, isSuperAdmin(actor))
        await prisma.$transaction(async tx => {
            // As adding one does: its date says which month's payroll waits for it, and an approval holds these as it looks (Codex on PR 682).
            const { ExpensePayslipService } = await import("./expense-payslip.service")
            await ExpensePayslipService.lock(tx, before.companyId)
            if (newReceipt && await receiptTaken(tx, [newReceipt], before.companyId)) throw new Error("COST_RECEIPT_INVALID")
            const { count } = await tx.expense.updateMany({
                where: { id, status: "WAITING", addedById: before.addedById, updatedAt: before.updatedAt },
                data: { amount: new Prisma.Decimal(next.amount.toFixed(2)), spentOn: asDay(next.spentOn), purpose: next.purpose, nameEntryId: next.nameEntryId, details: next.details, receiptUrl: next.receiptUrl },
            }).catch((e: { code?: string }) => {
                throw e?.code === "P2002" ? new Error("COST_RECEIPT_INVALID") : e
            })
            if (count === 0) throw await this.whyNot(tx, id)
            await AuditLogService.log("UPDATE_EXPENSE", "EXPENSE", id, {
                tx, ...auditActor(actor),
                ...changesOf(
                    { amount: before.amount.toFixed(2), date: before.spentOn.toISOString().slice(0, 10), purpose: before.purpose, details: before.details, hasAttachment: !!before.receiptUrl },
                    { amount: next.amount.toFixed(2), date: next.spentOn, purpose: next.purpose, details: next.details, hasAttachment: !!next.receiptUrl },
                ),
                details: { companyId: before.companyId, forUserId: before.userId, ...(before.receiptUrl && next.receiptUrl && before.receiptUrl !== next.receiptUrl && { attachmentReplaced: true }) },
            })
        })
        // The receipt it no longer has goes from storage.
        if (before.receiptUrl && before.receiptUrl !== next.receiptUrl) await removeReceipts([before.receiptUrl], before.companyId)
    }

    /** Why a change or a deletion found it otherwise: decided or gone, or changed meanwhile. */
    private static async whyNot(db: Db, id: string): Promise<Error> {
        const now = await db.expense.findUnique({ where: { id }, select: { status: true } })
        return new Error(now?.status === "WAITING" ? "EXPENSE_CHANGED" : "EXPENSE_ALREADY_DECIDED")
    }

    /**
     * Deletes one while it waits (LATER_CHANGES_PLAN.md §7.66): by whoever
     * added it, or by whoever may delete others' before approval, the Super
     * Admin among them. Its receipt goes with it; the audit log keeps what it
     * was. As it was read, and as the list showed it (`seenAt`, its last
     * change): one changed meanwhile, in another window, is refused, and one
     * decided is never deleted.
     */
    static async remove(id: string, actor: ExpenseActor, seenAt?: string | null): Promise<void> {
        const before = await prisma.expense.findFirst({
            where: { id, taskCostId: null },
            select: { companyId: true, userId: true, addedById: true, status: true, receiptUrl: true, amount: true, spentOn: true, purpose: true, details: true, updatedAt: true },
        })
        if (!before || !mayRemove(actor, before)) throw new Error("EXPENSE_NOT_FOUND")
        if (before.status !== "WAITING") throw new Error("EXPENSE_ALREADY_DECIDED")
        if (seenAt && seenAt !== before.updatedAt.toISOString()) throw new Error("EXPENSE_CHANGED")
        await prisma.$transaction(async tx => {
            const { count } = await tx.expense.deleteMany({ where: { id, status: "WAITING", updatedAt: before.updatedAt } })
            if (count === 0) throw await this.whyNot(tx, id)
            await AuditLogService.log("DELETE_EXPENSE", "EXPENSE", id, {
                tx, ...auditActor(actor),
                details: {
                    companyId: before.companyId, forUserId: before.userId, amount: before.amount.toFixed(2), date: before.spentOn.toISOString().slice(0, 10),
                    purpose: before.purpose, details: before.details, hasAttachment: !!before.receiptUrl,
                },
            })
        })
        if (before.receiptUrl) await removeReceipts([before.receiptUrl], before.companyId)
    }

    /**
     * The expense, for whoever may decide it: Approve expenses as far as it
     * reaches, one's own included. Not found to anyone else, so its being
     * there isn't told.
     */
    private static async decidable(id: string, actor: ExpenseActor) {
        const r = await prisma.expense.findFirst({
            where: { id, taskCostId: null },
            select: { id: true, companyId: true, userId: true, addedById: true, amount: true, spentOn: true, updatedAt: true, user: { select: { teamLeaderId: true, firstName: true } } },
        })
        if (!r || !can(actor.user, "expenses.approve", { companyId: r.companyId, userId: r.userId, teamLeaderId: r.user.teamLeaderId })) throw new Error("EXPENSE_NOT_FOUND")
        return r
    }

    /**
     * Decides one, once, while it waits, and as it was seen: `seenAt`, its
     * last change as Review showed it, refuses one changed meanwhile, so
     * nobody approves an amount they didn't see.
     */
    private static async decide(id: string, actor: ExpenseActor, decision: { status: "APPROVED" } | { status: "REJECTED"; reason: string }, seenAt?: string | null) {
        const r = await this.decidable(id, actor)
        const seen = seenAt ? new Date(seenAt) : r.updatedAt
        if (Number.isNaN(seen.getTime())) throw new Error("EXPENSE_CHANGED")
        await prisma.$transaction(async tx => {
            const approved = decision.status === "APPROVED"
            const method = approved ? await this.automaticMethodFor(tx, r.companyId) : null
            const { count } = await tx.expense.updateMany({
                where: { id, status: "WAITING", updatedAt: seen, amount: r.amount },
                data: {
                    status: decision.status, decidedAt: new Date(), decidedById: personId(actor),
                    rejectionReason: decision.status === "REJECTED" ? decision.reason : null,
                },
            })
            if (count === 0) {
                const now = await tx.expense.findUnique({ where: { id }, select: { status: true } })
                throw new Error(!now ? "EXPENSE_NOT_FOUND" : now.status === "WAITING" ? "EXPENSE_CHANGED" : "EXPENSE_ALREADY_DECIDED")
            }
            await AuditLogService.log(approved ? "APPROVE_EXPENSE" : "REJECT_EXPENSE", "EXPENSE", id, {
                tx, ...auditActor(actor),
                details: { companyId: r.companyId, forUserId: r.userId, amount: r.amount.toFixed(2), ...(approved ? {} : { reason: decision.reason }) },
            })
            if (method) await this.applyAutomaticPayment(tx, r, method, actor)
            // Whose it is; and, rejected, whoever added it for them too. Not whoever decided it.
            const toTell = new Set([r.userId, ...(!approved && r.addedById ? [r.addedById] : [])])
            toTell.delete(actor.user.id)
            const { NotificationService } = await import("./notification.service")
            await NotificationService.notifyMany(
                [...toTell], "EXPENSE_RESULT",
                approved ? { key: "notice_expense_approved" } : { key: "notice_expense_rejected", params: { reason: { key: "notice_reason_suffix", params: { reason: decision.reason } } } },
                id, tx,
            )
        }, { timeout: 120_000 })
    }

    private static async automaticMethodFor(tx: Prisma.TransactionClient, companyId: string) {
        const { ExpensePayslipService } = await import("./expense-payslip.service")
        await ExpensePayslipService.lock(tx, companyId)
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR SHARE`
        const company = await tx.company.findUnique({ where: { id: companyId }, select: { reimbursementMethods: true } })
        return automaticReimbursementMethod(company?.reimbursementMethods ?? [])
    }

    private static async applyAutomaticPayment(
        tx: Prisma.TransactionClient,
        expense: { id: string; companyId: string; userId: string; amount: Prisma.Decimal; spentOn: Date },
        way: "CUSTODY" | "PAYSLIP",
        actor: ExpenseActor,
    ) {
        const person = await tx.user.findFirst({
            where: { id: expense.userId, companyId: expense.companyId },
            select: { status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } },
        })
        const { id, companyId, userId } = expense
        const fail = async (automaticPaymentFailure: string) => {
            await tx.expense.update({ where: { id }, data: { automaticPaymentFailure } })
        }
        if (!person || person.status === "DELETED") return fail("REIMBURSEMENT_RECIPIENT_UNAVAILABLE")

        let month: PayrollMonthOf | null = null
        if (way === "CUSTODY") {
            await CashAdvanceService.lockPerson(tx, userId)
            const running = await CashAdvanceService.runningForReimbursement(companyId, userId, tx)
            if (running === null) return fail("CASH_ADVANCES_OFF")
            await CashAdvanceService.spendOnExpense(tx, companyId, userId, Number(expense.amount), id, { id: actor.user.id, name: actor.user.name }, running)
        } else {
            month = await this.payslipMonthOf(tx, companyId, person, dayOf(expense.spentOn))
            if (!month) return fail("EXPENSE_PAYSLIP_UNAVAILABLE")
        }

        await tx.expense.update({
            where: { id },
            data: month
                ? { payWay: "PAYSLIP", payslipYear: month.year, payslipMonth: month.month, paidById: personId(actor) }
                : { status: "PAID", payWay: "CUSTODY", fromCustody: expense.amount, paidAt: new Date(), paidById: personId(actor) },
        })
        await AuditLogService.log("PAY_EXPENSE", "EXPENSE", id, {
            tx, ...auditActor(actor), details: { companyId, forUserId: userId, amount: expense.amount.toFixed(2), way, automatic: true },
        })
    }

    /** Approves one while it waits. */
    static async approve(id: string, actor: ExpenseActor, seenAt?: string | null): Promise<void> {
        await this.decide(id, actor, { status: "APPROVED" }, seenAt)
    }

    /** Rejects one while it waits, with why: needed, up to 300 characters. */
    static async reject(id: string, actor: ExpenseActor, reason: unknown, seenAt?: string | null): Promise<void> {
        const why = reasonOf(reason)
        if (!why) throw new Error("EXPENSE_REASON_NEEDED")
        await this.decide(id, actor, { status: "REJECTED", reason: why }, seenAt)
    }

    /**
     * The expense, for whoever may pay it back: Pay expenses as far as it
     * reaches, the Super Admin's in a company too. Not found to whoever sees
     * none of it, and refused to whoever sees it, by Approve expenses, but
     * may not pay it.
     */
    private static async payable(id: string, actor: ExpenseActor) {
        const r = await prisma.expense.findFirst({
            where: { id, taskCostId: null },
            select: { id: true, companyId: true, userId: true, amount: true, spentOn: true, status: true, updatedAt: true, user: { select: { teamLeaderId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } } } },
        })
        const scope = r && { companyId: r.companyId, userId: r.userId, teamLeaderId: r.user.teamLeaderId }
        if (!r || !scope || (!can(actor.user, "expenses.pay", scope) && !can(actor.user, "expenses.approve", scope))) throw new Error("EXPENSE_NOT_FOUND")
        if (!can(actor.user, "expenses.pay", scope)) throw new Error("FORBIDDEN")
        return r
    }

    /**
     * The payroll month one spent on a day (`spentOn`, "2026-12-20") would be
     * added to on a payslip (LATER_CHANGES_PLAN.md §7.25, 25b-2; MIGHTY_PLAN.md
     * §7.85): the payroll month that day falls in, by when payroll closes, or,
     * once that one is approved, the first after the latest approved. None where the company hasn't Payroll, whose it is no longer
     * works there, or is an owner that month, as owners aren't on payroll
     * (§7.3; Codex on PR 465).
     */
    static async payslipMonthOf(db: Db, companyId: string, owner: { status: string; ownerPeriods: { id: string; startsAt: Date; endsAt: Date | null }[] }, spentOn: string): Promise<PayrollMonthOf | null> {
        // Payroll leaves out whoever has left or was removed (Codex on PR 465).
        if (owner.status === "ARCHIVED" || owner.status === "DELETED") return null
        if (!(await companyHasModule(companyId, "PAYROLL", db))) return null
        const key = (await PayrollPeriodService.payrollMonthsOf(db, companyId, [spentOn])).get(spentOn)
        const spentIn = key ? payrollMonthOfKey(key) : null
        if (!spentIn) return null
        const approved = await db.payrollRun.findFirst({
            where: { companyId, status: { in: ["APPROVED", "PAID"] } },
            orderBy: [{ year: "desc" }, { month: "desc" }],
            select: { year: true, month: true },
        })
        const month = payslipMonthFor(spentIn, approved)
        return ownerIn(owner.ownerPeriods, `${month.year}-${String(month.month).padStart(2, "0")}`) ? null : month
    }

    /**
     * What Pay back offers: running custody when enabled, and the next
     * payslip when there is an eligible payroll month.
     */
    static async payBackFor(id: string, actor: ExpenseActor): Promise<{ custody: boolean; held: number; payslip: PayrollMonthOf | null; methods: PayBackWay[] }> {
        const r = await this.payable(id, actor)
        const [held, payslip, company] = await Promise.all([
            CashAdvanceService.runningForReimbursement(r.companyId, r.userId),
            this.payslipMonthOf(prisma, r.companyId, r.user, dayOf(r.spentOn)),
            prisma.company.findUnique({ where: { id: r.companyId }, select: { reimbursementMethods: true } }),
        ])
        const methods = manualReimbursementMethods(company?.reimbursementMethods ?? [], { custody: held !== null, payslip: !!payslip })
        return { custody: methods.includes("CUSTODY"), held: held ?? 0, payslip: methods.includes("PAYSLIP") ? payslip : null, methods }
    }

    /**
     * Pays one back, once, while it's approved, and as it was seen (`seenAt`,
     * its last change as Pay back showed it): in cash, or from its owner's
     * custody, part or all of it, the rest in cash (LATER_CHANGES_PLAN.md
     * §7.25, 25b-1). Deducts from running custody, with a Spent entry naming
     * the expense. Going below zero requires the confirmed balance. Whose it is is told,
     * unless they paid it themselves.
     */
    static async payBack(id: string, session: ExpenseActor, how: { way: unknown; fromCustody?: unknown; seenAt: string | null; seenRunning?: number }): Promise<void> {
        const r = await this.payable(id, session)
        if (how.way !== "CASH" && how.way !== "CUSTODY" && how.way !== "PAYSLIP") throw new Error("EXPENSE_PAY_WAY_INVALID")
        const fromCustody = how.way === "CUSTODY" ? custodyPartOf(how.fromCustody, Number(r.amount)) : null
        if (how.way === "CUSTODY" && fromCustody === null) throw new Error("EXPENSE_CUSTODY_INVALID")
        // As Pay back showed it, always: without when that was, it's taken as changed meanwhile (Codex on PR 462).
        const seen = how.seenAt ? new Date(how.seenAt) : null
        if (!seen || Number.isNaN(seen.getTime())) throw new Error("EXPENSE_CHANGED")
        // Pay expenses is high-risk: a recent code, as every other payment asks (Codex on PR 462).
        await assertStepUp(session, "expenses.pay")
        if (how.way === "PAYSLIP") return this.addToPayslip(r, session, seen)
        await prisma.$transaction(async tx => {
            // Not one added to a payslip, which its payroll pays (25b-2), unless whose it is has left payroll since:
            // then it's paid this way instead, under approval's lock so a payroll can't pay it too (Codex on PR 465).
            const { ExpensePayslipService } = await import("./expense-payslip.service")
            await ExpensePayslipService.lock(tx, r.companyId)
            const method = how.way as "CASH" | "CUSTODY"
            const wanted: PayBackWay[] = fromCustody !== null && fromCustody < Number(r.amount) ? [method, "CASH"] : [method]
            await assertConfiguredReimbursementMethods(tx, [r.companyId], wanted)
            const kept = await tx.expense.findUnique({ where: { id }, select: { payWay: true, paidAt: true, payslipYear: true, payslipMonth: true } })
            const reopened = !!kept && leftPayroll(r.user, kept)
            const { count } = await tx.expense.updateMany({
                where: { id, status: "APPROVED", payWay: reopened ? "PAYSLIP" : null, paidAt: null, updatedAt: seen },
                data: {
                    status: "PAID", payWay: how.way as "CASH" | "CUSTODY", paidAt: new Date(), paidById: personId(session),
                    fromCustody: fromCustody === null ? null : new Prisma.Decimal(fromCustody.toFixed(2)), automaticPaymentFailure: null,
                    payslipYear: null, payslipMonth: null,
                },
            })
            if (count === 0) {
                const now = await tx.expense.findUnique({ where: { id }, select: { status: true, payWay: true } })
                throw new Error(whyNotPayable(now))
            }
            if (fromCustody !== null) {
                await CashAdvanceService.spendOnExpense(tx, r.companyId, r.userId, fromCustody, id, { id: session.user.id, name: session.user.name ?? null }, how.seenRunning)
            }
            const inCash = Math.round((Number(r.amount) - (fromCustody ?? 0)) * 100) / 100
            await AuditLogService.log("PAY_EXPENSE", "EXPENSE", id, {
                tx, ...auditActor(session),
                details: { companyId: r.companyId, forUserId: r.userId, amount: r.amount.toFixed(2), way: how.way, fromCustody: (fromCustody ?? 0).toFixed(2), inCash: inCash.toFixed(2) },
            })
            if (r.userId !== session.user.id) {
                const { NotificationService } = await import("./notification.service")
                await NotificationService.notifyMany([r.userId], "EXPENSE_RESULT", { key: "notice_expense_paid" }, id, tx)
            }
        })
    }

    /**
     * Adds an approved one to the next payslip (LATER_CHANGES_PLAN.md §7.25,
     * 25b-2), once, and as it was seen: kept for the month Pay back named, it
     * stays approved until that month's payroll is approved and marks it
     * paid. A month approved meanwhile passes it on. Refused where
     * the company hasn't Payroll or whose it is no longer works there.
     */
    private static async addToPayslip(r: { id: string; companyId: string; userId: string; amount: Prisma.Decimal; spentOn: Date; user: { status: string; ownerPeriods: { id: string; startsAt: Date; endsAt: Date | null }[] } }, session: ExpenseActor, seen: Date): Promise<void> {
        await prisma.$transaction(async tx => {
            // After any approval under way: it's then read as approved, and the next month is named (Codex on PR 465).
            const { ExpensePayslipService } = await import("./expense-payslip.service")
            await ExpensePayslipService.lock(tx, r.companyId)
            await assertConfiguredReimbursementMethods(tx, [r.companyId], ["PAYSLIP"])
            const month = await this.payslipMonthOf(tx, r.companyId, r.user, dayOf(r.spentOn))
            if (!month) throw new Error("EXPENSE_PAYSLIP_UNAVAILABLE")
            const { count } = await tx.expense.updateMany({
                where: { id: r.id, status: "APPROVED", payWay: null, updatedAt: seen },
                data: { payWay: "PAYSLIP", payslipYear: month.year, payslipMonth: month.month, paidById: personId(session), automaticPaymentFailure: null },
            })
            if (count === 0) {
                const now = await tx.expense.findUnique({ where: { id: r.id }, select: { status: true, payWay: true } })
                throw new Error(whyNotPayable(now))
            }
            await AuditLogService.log("PAY_EXPENSE", "EXPENSE", r.id, {
                tx, ...auditActor(session),
                details: { companyId: r.companyId, forUserId: r.userId, amount: r.amount.toFixed(2), way: "PAYSLIP", payslipYear: month.year, payslipMonth: month.month },
            })
        }, { timeout: 120_000 })
    }

    /**
     * My costs' Task costs (DESIGN.md §5.5, My costs): one's own costs on
     * tasks, newest first, a page at a time, each with its task, what custody
     * paid of it and whether it's paid: by custody in full, or its share
     * marked paid (Codex on PR 460). Only one's own, and none for the Super
     * Admin.
     */
    static async ownTaskCosts(actor: ExpenseActor, options: { page?: unknown } = {}): Promise<OwnTaskCostPage> {
        const { id: authorId, companyId } = actor.user
        if (isSuperAdmin(actor) || !companyId) {
            return { rows: [], total: 0, pages: 1, page: 1, totals: { outstanding: "0.00", recordedThisMonth: "0.00" } }
        }
        const where = { authorId, task: { companyId } }
        const zone = await filterTimeZone(companyId)
        const now = new Date()
        const monthStart = startOfMonthIn(now, zone)
        // Sum before pagination. A missing payment entry also leaves the share unpaid.
        const [{ total, outstanding, recordedThisMonth }] = await prisma.$queryRaw<{
            total: number; outstanding: Prisma.Decimal; recordedThisMonth: Prisma.Decimal
        }[]>`
            SELECT count(*)::int AS total,
                coalesce(sum(greatest(cost.amount - cost."fromAdvance", 0)) FILTER (
                    WHERE task."memberPaymentStatus" ->> ${authorId}::text IS DISTINCT FROM 'PAID'
                        -- Paid back on its own, as its row says (PR 500).
                        AND NOT EXISTS (SELECT 1 FROM "Expense" paid WHERE paid."taskCostId" = cost.id AND paid.status = 'PAID')
                ), 0) AS outstanding,
                coalesce(sum(cost.amount) FILTER (
                    WHERE cost."createdAt" >= ${monthStart} AND cost."createdAt" <= ${now}
                ), 0) AS "recordedThisMonth"
            FROM "TaskCost" cost
            JOIN "Task" task ON task.id = cost."taskId"
            WHERE cost."authorId" = ${authorId} AND task."companyId" = ${companyId}
        `
        const { page, pages } = pageOf(options.page, total)
        const rows = await prisma.taskCost.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * EXPENSE_PAGE,
            take: EXPENSE_PAGE,
            select: { id: true, amount: true, fromAdvance: true, description: true, createdAt: true, reimbursement: { select: { status: true } }, task: { select: { id: true, title: true, memberPaymentStatus: true } } },
        })
        return {
            total, pages, page,
            totals: { outstanding: outstanding.toFixed(2), recordedThisMonth: recordedThisMonth.toFixed(2) },
            rows: rows.map(r => {
                const paid = r.fromAdvance.gte(r.amount) || r.reimbursement?.status === "PAID" || (r.task.memberPaymentStatus as Record<string, string> | null)?.[authorId] === "PAID"
                return {
                    id: r.id, taskId: r.task.id, taskTitle: r.task.title, description: r.description,
                    amount: r.amount.toFixed(2), fromAdvance: r.fromAdvance.toFixed(2), paid, createdAt: r.createdAt.toISOString(),
                }
            }),
        }
    }

    /**
     * Whose expenses this person's list reaches: with `mine`, only their own,
     * for whoever may add or approve their own; else as far as Approve
     * expenses (or Pay expenses) reaches, the whole company or a Team
     * Leader's team and their own; the Super Admin, the company named. Whoever
     * may delete others' before approval (§7.66) also sees what waits in the
     * whole company, and their own; not with `decides`, the statement's.
     * Refused with FORBIDDEN where it reaches none. The list and the tab's
     * count of those waiting read the same.
     */
    private static reach(actor: ExpenseActor, options: { mine?: boolean; companyId?: string | null; decides?: boolean }): Prisma.ExpenseWhereInput {
        if (options.mine) {
            if (isSuperAdmin(actor) || !actor.user.companyId) throw new Error("FORBIDDEN")
            const own = { companyId: actor.user.companyId, userId: actor.user.id }
            if (!can(actor.user, "expenses.add_own", own) && !can(actor.user, "expenses.approve", own)) throw new Error("FORBIDDEN")
            return { taskCostId: null, companyId: actor.user.companyId, userId: actor.user.id }
        }
        const scope = [grantFor(actor.user, "expenses.pay"), grantFor(actor.user, "expenses.approve")]
        if (scope.includes("ALL")) return { taskCostId: null, ...(options.companyId ? { companyId: options.companyId } : {}) }
        if (!actor.user.companyId) throw new Error("FORBIDDEN")
        if (scope.includes("COMPANY")) return { taskCostId: null, companyId: actor.user.companyId }
        const team: Prisma.ExpenseWhereInput[] = scope.includes("TEAM") ? [{ user: { teamLeaderId: actor.user.id } }] : []
        const waiting: Prisma.ExpenseWhereInput[] = !options.decides && mayDeleteWaitingCosts(actor.user) ? [{ status: "WAITING" }] : []
        if (team.length || waiting.length) return { taskCostId: null, companyId: actor.user.companyId, OR: [{ userId: actor.user.id }, ...team, ...waiting] }
        throw new Error("FORBIDDEN")
    }

    /** Whether this receipt is on an expense this person's lists reach, theirs or others' (LATER_CHANGES_PLAN.md §7.77). */
    static async seesReceipt(actor: ExpenseActor, receiptUrl: string): Promise<boolean> {
        for (const mine of [true, false]) {
            let reach: Prisma.ExpenseWhereInput
            try {
                reach = this.reach(actor, { mine })
            } catch {
                continue // this list reaches none
            }
            if (await prisma.expense.findFirst({ where: { AND: [{ receiptUrl }, reach] }, select: { id: true } })) return true
        }
        return false
    }

    /**
     * How many wait for approval in this person's Expenses tab: the count
     * beside its name. None where it reaches none. With `decides`, those
     * they may approve, less what they may only delete (§7.74).
     */
    static async waitingCount(actor: ExpenseActor, companyId?: string | null, { decides = false }: { decides?: boolean } = {}): Promise<number> {
        try {
            return await prisma.expense.count({ where: { ...this.reach(actor, { companyId, decides }), status: "WAITING" } })
        } catch (e) {
            if ((e as Error).message === "FORBIDDEN") return 0
            throw e
        }
    }

    /** What those someone may approve add up to, and when the first of them was added (LATER_CHANGES_PLAN.md §7.73). */
    static async waitingToApprove(actor: ExpenseActor, companyId: string): Promise<{ total: number; oldest: Date | null }> {
        const { _sum, _min } = await prisma.expense.aggregate({
            where: { ...this.reach(actor, { companyId, decides: true }), status: "WAITING" }, _sum: { amount: true }, _min: { createdAt: true },
        })
        return { total: Number(_sum.amount ?? 0), oldest: _min.createdAt }
    }

    /** How many of those they may approve were approved in a period, and what they add up to (LATER_CHANGES_PLAN.md §7.73). */
    static async approvedTotal(actor: ExpenseActor, companyId: string, period: { gte: Date; lt: Date }): Promise<{ count: number; total: number }> {
        const { _count, _sum } = await prisma.expense.aggregate({
            where: { AND: [this.reach(actor, { companyId, decides: true }), approvedWithin(period)] }, _count: { _all: true }, _sum: { amount: true },
        })
        return { count: _count._all, total: Number(_sum.amount ?? 0) }
    }

    /** The Expenses tab's reach, reported by date spent, with all claim statuses. */
    static async statement(actor: ExpenseActor, options: {
        companyId?: string | null; from?: string | null; to?: string | null; locale: Locale
    }, now = new Date()): Promise<ExpenseStatement> {
        if (isSuperAdmin(actor) && !options.companyId) throw new Error("EXPENSE_STATEMENT_COMPANY_REQUIRED")
        const reach = this.reach(actor, { companyId: options.companyId, decides: true })
        const companyId = isSuperAdmin(actor) ? options.companyId : actor.user.companyId
        if (!companyId) throw new Error("FORBIDDEN")
        const company = await prisma.company.findUnique({
            where: { id: companyId }, select: { name: true, nameAr: true, logoUrl: true, timezone: true },
        })
        if (!company) throw new Error("EXPENSE_STATEMENT_COMPANY_NOT_FOUND")
        const { timezone, ...identity } = company
        const issuedOn = calendarDateStr(now, timezone)
        const period = statementPeriod(options.from, options.to, issuedOn)
        const rows = await prisma.expense.findMany({
            where: { ...reach, companyId, spentOn: { gte: asDay(period.from), lte: asDay(period.to) } },
            select: {
                id: true, spentOn: true, purpose: true, details: true, status: true, amount: true,
                nameEntry: { select: { name: true, companyId: true } }, user: { select: NAME },
            },
            orderBy: [{ spentOn: "asc" }, { id: "asc" }],
            take: EXPENSE_STATEMENT_LIMIT + 1,
        })
        if (rows.length > EXPENSE_STATEMENT_LIMIT) throw new Error("EXPENSE_STATEMENT_TOO_MANY")
        const groups = expenseStatementGroups(rows.map(r => ({
            id: r.id, day: r.spentOn.toISOString().slice(0, 10), person: personName(r.user, options.locale),
            name: r.purpose, savedName: r.nameEntry?.companyId === companyId ? r.nameEntry.name : null,
            details: r.details, status: r.status, amountMinor: toMinor(r.amount.toString()),
        })))
        return {
            company: identity, scope: reach.OR ? "team" : "company", issuedOn, period, groups, count: rows.length,
            totalMinor: groups.reduce((sum, group) => sum + group.totalMinor, 0),
        }
    }

    /**
     * The Expenses tab's list, as far as Approve expenses (or Pay expenses)
     * reaches: the whole company, or a Team Leader's team and their own; or,
     * with `mine`, My costs': only one's own, whoever added it. Newest first,
     * a page at a time, filtered by whose, its status and a search of what
     * it was for and whose it is, all asked of the database (Codex on PR
     * 460). The totals are of everything the person and the search keep,
     * whatever its status; the person filter lists everyone in reach.
     */
    static async list(actor: ExpenseActor, options: {
        mine?: boolean; status?: unknown; companyId?: string | null; locale?: Locale; page?: unknown; person?: unknown; q?: unknown; costName?: unknown; approved?: string | null; team?: boolean
    }): Promise<ExpensePage> {
        const status = EXPENSE_STATUSES.find(s => s === options.status)
        const locale: Locale = options.locale === "ar" ? "ar" : "en"
        const everyone = this.reach(actor, options)
        // Their team's and their own alone, opened from a number on Home that counted those (§7.74). Narrowing only.
        const reach = options.team && !options.mine ? this.reach({ ...actor, user: seenAt(actor.user as never, "TEAM") }, options) : everyone
        const person = typeof options.person === "string" && options.person ? options.person : null
        const q = typeof options.q === "string" ? options.q.trim().slice(0, 100) : ""
        // A saved cost name, in the company in view: one from elsewhere keeps nothing (the owner's choice on PR 460).
        const costName = typeof options.costName === "string" && options.costName
            ? expenseNamed(await ListService.filterName("COST_NAME", options.costName, options.companyId ?? actor.user.companyId ?? null))
            : null
        const approvedIn = await periodIn(options.approved, options.companyId ?? actor.user.companyId ?? null)
        const kept: Prisma.ExpenseWhereInput = {
            AND: [
                reach,
                ...(approvedIn ? [approvedWithin(approvedIn)] : []),
                ...(person ? [{ userId: person }] : []),
                ...(costName ? [costName] : []),
                ...(q ? [{
                    OR: [
                        { purpose: { contains: q, mode: "insensitive" as const } },
                        { details: { contains: q, mode: "insensitive" as const } },
                        ...(["firstName", "lastName", "firstNameAr", "lastNameAr"] as const).map(f => ({ user: { [f]: { contains: q, mode: "insensitive" as const } } })),
                    ],
                }] : []),
            ],
        }
        const where: Prisma.ExpenseWhereInput = status ? { AND: [kept, { status }] } : kept

        const zone = await filterTimeZone(options.companyId ?? actor.user.companyId ?? null)
        const monthStart = startOfMonthIn(new Date(), zone)
        const totalOf = async (extra: Prisma.ExpenseWhereInput): Promise<ExpenseTotal> => {
            const found = await prisma.expense.aggregate({ where: { AND: [kept, extra] }, _sum: { amount: true }, _count: { _all: true } })
            return { amount: (found._sum.amount ?? new Prisma.Decimal(0)).toFixed(2), count: found._count._all }
        }
        const [total, waiting, approved, paidThisMonth, persons, waitingInReach] = await Promise.all([
            prisma.expense.count({ where }),
            totalOf({ status: "WAITING" }),
            totalOf({ status: "APPROVED" }),
            // Paid back this month, by the day it was paid (25b).
            totalOf({ status: "PAID", paidAt: { gte: monthStart } }),
            prisma.expense.findMany({ where: reach, distinct: ["userId"], take: 1000, select: { userId: true, user: { select: NAME } } }),
            // The tab's count, whatever the filters: drawn again with the list (Codex on PR 460).
            prisma.expense.count({ where: { AND: [everyone, { status: "WAITING" }] } }),
        ])
        const { page, pages } = pageOf(options.page, total)
        const rows = await prisma.expense.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * EXPENSE_PAGE,
            take: EXPENSE_PAGE,
            select: {
                id: true, userId: true, addedById: true, amount: true, spentOn: true, purpose: true, nameEntryId: true, details: true, receiptUrl: true, status: true,
                createdAt: true, updatedAt: true, decidedAt: true, rejectionReason: true, automaticPaymentFailure: true, companyId: true,
                payWay: true, fromCustody: true, paidAt: true, payslipYear: true, payslipMonth: true,
                user: { select: { ...NAME, teamLeaderId: true, status: true, ownerPeriods: { select: { id: true, startsAt: true, endsAt: true } } } },
                addedBy: { select: NAME },
                decidedBy: { select: NAME },
                paidBy: { select: NAME },
            },
        })
        return {
            total, pages, page, waiting: waitingInReach,
            totals: { waiting, approved, paidThisMonth },
            persons: persons
                .map(p => ({ id: p.userId, name: personName(p.user, locale) }))
                .sort((a, b) => a.name.localeCompare(b.name, locale)),
            rows: rows.map(r => ({
                id: r.id,
                userId: r.userId,
                personName: personName(r.user, locale),
                addedById: r.addedById,
                addedByName: r.addedBy ? personName(r.addedBy, locale) : null,
                amount: r.amount.toFixed(2),
                spentOn: r.spentOn.toISOString().slice(0, 10),
                purpose: r.purpose,
                nameEntryId: r.nameEntryId,
                details: r.details,
                receiptUrl: r.receiptUrl,
                status: r.status,
                createdAt: r.createdAt.toISOString(),
                updatedAt: r.updatedAt.toISOString(),
                decidedAt: r.decidedAt?.toISOString() ?? null,
                decidedByName: r.decidedBy ? personName(r.decidedBy, locale) : null,
                rejectionReason: r.rejectionReason,
                automaticPaymentFailure: r.automaticPaymentFailure,
                mayChange: !!r.addedById && mayChange({ status: r.status, addedById: r.addedById }, actor.user.id),
                mayDelete: r.status === "WAITING" && mayRemove(actor, r),
                mayDecide: r.status === "WAITING" && can(actor.user, "expenses.approve", { companyId: r.companyId, userId: r.userId, teamLeaderId: r.user.teamLeaderId }),
                // Not one added to a payslip, its payroll pays it (25b-2), unless whose it is has left payroll since (Codex on PR 465).
                mayPay: r.status === "APPROVED" && (!r.payWay || leftPayroll(r.user, r)) && can(actor.user, "expenses.pay", { companyId: r.companyId, userId: r.userId, teamLeaderId: r.user.teamLeaderId }),
                payWay: r.payWay,
                fromCustody: r.fromCustody?.toFixed(2) ?? null,
                paidAt: r.paidAt?.toISOString() ?? null,
                paidOn: r.paidAt ? calendarDateStr(r.paidAt, zone) : null,
                payslip: r.payslipYear !== null && r.payslipMonth !== null ? { year: r.payslipYear, month: r.payslipMonth } : null,
                paidByName: r.paidBy ? personName(r.paidBy, locale) : null,
            })),
        }
    }
}

/** Which page to show of so many: the one asked for, from the first to the last there is. */
function pageOf(asked: unknown, total: number): { page: number; pages: number } {
    const pages = Math.max(1, Math.ceil(total / EXPENSE_PAGE))
    const n = Math.floor(Number(asked))
    return { pages, page: Number.isFinite(n) ? Math.min(Math.max(n, 1), pages) : 1 }
}
