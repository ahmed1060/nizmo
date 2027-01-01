import { prisma } from "@/lib/prisma"
import { sendPlainEmail, type SendOutcome } from "@/lib/email"
import { nextIssueBatch, ISSUE_BATCH_SIZE } from "@/lib/register"
import { deductionsOf, deductionWords } from "@/lib/payroll-deductions"
import { settlementAdjustmentsOf } from "@/lib/payslip-line-label"
import { nameInArabic } from "@/lib/names"
import { loggedAs } from "@/lib/client-session"
import type { Locale } from "@/lib/translations"
import { ExpenseSettlementService } from "./expense-settlement.service"
import { LOCK_WAIT } from "./attendance-lock"

/**
 * Getting the money out, and getting the documents to the people they are about.
 *
 * The last phase, and the one where every failure is visible to somebody
 * outside the company. A payslip sent twice, a payslip never sent, a month
 * marked paid that was not — these are not internal inconsistencies, they are
 * conversations with an employee.
 *
 * So two rules run through all of it. Nothing is sent from a draft, because a
 * provisional figure in somebody's inbox cannot be recalled. And emailedAt is
 * stamped as each individual send succeeds rather than after the batch, so a
 * timeout costs a pause instead of sixty people receiving their payslip twice.
 */
export class PayrollDeliveryService {
    /**
     * Mark an approved month as paid.
     *
     * Separate from approval on purpose: approving says the figures are right,
     * and this says the money has moved. Collapsing them would make a mistake in
     * the first one unrecoverable, and there is usually a day or more between
     * them in practice.
     */
    static async markPaid(companyId: string, year: number, month: number, session: any, paidAt?: Date) {
        const run = await prisma.payrollRun.findUnique({
            where: { companyId_month_year: { companyId, month, year } },
        })
        if (!run) throw new Error("RUN_NOT_FOUND")
        if (run.status === "PAID") throw new Error("ALREADY_PAID")
        if (run.status !== "APPROVED") throw new Error("NOT_APPROVED")

        const when = paidAt ?? new Date()

        return prisma.$transaction(async (tx) => {
            // Still approved: its approval may have been rolled back since it was read (LATER_CHANGES_PLAN.md §7.85).
            const { count } = await tx.payrollRun.updateMany({
                where: { id: run.id, status: "APPROVED" },
                data: { status: "PAID", paidAt: when, paidById: session?.user?.id ?? null },
            })
            if (count === 0) throw new Error("NOT_APPROVED")
            const updated = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } })

            // The settlements this run carried move with it. A settlement left
            // APPROVED after its run is PAID is a person who has been paid
            // according to one table and is still owed according to another.
            await tx.finalSettlement.updateMany({
                where: { payrollRunId: run.id, status: "APPROVED" },
                data: { status: "PAID" },
            })
            await ExpenseSettlementService.markPaid(tx, companyId, run.id, when,
                session?.user?.role === "SUPER_ADMIN" ? null : session?.user?.id ?? null, session.user)

            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("MARK_PAYROLL_PAID", "PAYROLL", run.id, {
                tx,
                userId: session?.user?.role !== "SUPER_ADMIN" ? session?.user?.id : null,
                superAdminId: session?.user?.role === "SUPER_ADMIN" ? session?.user?.id : null,
                details: { companyId, month, year, paidAt: when.toISOString() },
            })

            return updated
        })
    }

    private static payslipBody(person: string, company: string, monthLabel: string, net: string) {
        return [
            `Hello ${person},`,
            ``,
            `Your payslip for ${monthLabel} is ready.`,
            ``,
            `Net pay: ${net}`,
            ``,
            `If anything on it looks wrong, reply to this message and somebody will look at it.`,
            ``,
            company,
        ].join("\n")
    }

    /**
     * Send the next batch of payslips for a run.
     *
     * Sequential, because lib/email.ts sends through one Gmail account with no
     * queue and no retry, and firing them in parallel is how an account gets
     * rate-limited — which does not merely annoy somebody, it stops password
     * resets and sign-in codes for everyone.
     *
     * A reserved address is reported rather than stamped. It is not a failure
     * and never will be deliverable, but calling it "emailed" would be a lie in
     * a column the register reads to decide what is left.
     */
    static async issueBatch(
        companyId: string,
        year: number,
        month: number,
        session: any,
        size: number = ISSUE_BATCH_SIZE,
    ) {
        const run = await prisma.payrollRun.findUnique({
            where: { companyId_month_year: { companyId, month, year } },
            include: {
                company: { select: { name: true } },
                payslips: {
                    orderBy: { createdAt: "asc" },
                    // In Arabic too, for the screen to name whom a send skipped or failed on (LATER_CHANGES_PLAN.md §3.1, 8m).
                    include: { user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true } } },
                },
            },
        })
        if (!run) throw new Error("RUN_NOT_FOUND")
        // Nothing leaves a draft. A provisional figure in somebody's inbox
        // cannot be recalled, and "we will send a corrected one" is a sentence
        // that costs more trust than the original mistake.
        if (run.status === "DRAFT") throw new Error("RUN_IS_DRAFT")

        const { batch, remaining, total } = nextIssueBatch(run.payslips, size)
        const monthLabel = `${new Date(Date.UTC(year, month - 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })} ${year}`

        const sent: string[] = []
        const skipped: { name: string; nameAr: string | null }[] = []
        const failed: { name: string; nameAr: string | null; error: string }[] = []
        let rolledBack = false

        for (const payslip of batch) {
            const name = `${payslip.user.firstName} ${payslip.user.lastName}`.trim()
            try {
                // The month held as approved while this one goes and is stamped: rolling its approval
                // back waits, and then finds it sent. Rolled back first, the rest stay unsent
                // (LATER_CHANGES_PLAN.md §7.85).
                const outcome = await prisma.$transaction(async (tx): Promise<SendOutcome | "ROLLED_BACK"> => {
                    const [held] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "PayrollRun" WHERE id = ${run.id} FOR SHARE`
                    if (!held || held.status === "DRAFT" || !(await tx.payslip.findUnique({ where: { id: payslip.id }, select: { id: true } }))) return "ROLLED_BACK"
                    const outcome: SendOutcome = await sendPlainEmail(
                        payslip.user.email,
                        `Payslip — ${monthLabel}`,
                        this.payslipBody(name, run.company.name, monthLabel, Number(payslip.netAmount).toFixed(2)),
                    )
                    // Stamped here, one at a time, immediately. Stamping after
                    // the loop is what turns a timeout into a second send.
                    if (outcome === "SENT") await tx.payslip.update({ where: { id: payslip.id }, data: { emailedAt: new Date() } })
                    return outcome
                }, LOCK_WAIT)

                if (outcome === "ROLLED_BACK") { rolledBack = true; break }
                if (outcome === "SENT") {
                    sent.push(payslip.id)
                } else {
                    skipped.push({ name, nameAr: nameInArabic(payslip.user) })
                }
            } catch (error: any) {
                // One bad address must not stop the other twenty-four. It is
                // named, and its payslip stays unsent so the next batch retries
                // it.
                failed.push({ name, nameAr: nameInArabic(payslip.user), error: error?.message ?? String(error) })
            }
        }

        // One entry a press, with the payslips that went: who sent them, which emailedAt doesn't say.
        if (sent.length > 0) {
            const { AuditLogService } = await import("./audit-log.service")
            await AuditLogService.log("ISSUE_PAYSLIPS", "PAYROLL", run.id, {
                ...loggedAs(session?.user), links: sent.map(id => ({ type: "PAYSLIP", id })),
                details: { companyId, month, year, sent: sent.length, skipped: skipped.length, failed: failed.length },
            })
        }

        if (rolledBack) throw new Error("RUN_IS_DRAFT")
        return { sent: sent.length, skipped, failed, attempted: batch.length, remaining, total }
    }

    /** One document again, for somebody who asks. Usually a leaver. */
    static async resendSettlement(settlementId: string, session: any) {
        const settlement = await prisma.finalSettlement.findUnique({
            where: { id: settlementId },
            include: {
                user: { select: { firstName: true, lastName: true, email: true } },
                company: { select: { name: true } },
            },
        })
        if (!settlement) throw new Error("SETTLEMENT_NOT_FOUND")

        const name = `${settlement.user.firstName} ${settlement.user.lastName}`.trim()
        const net = Number(settlement.netAmount)
        // I1 made the statement deduct debts the person already owed, and this
        // email was still quoting the figure from before that deduction — so
        // the document said 5,000 and the email said 8,000 about the same
        // settlement. Two answers to one question, in the one channel that
        // reaches the person directly rather than waiting to be opened.
        const recovered = Number(settlement.debtRecoveredAmount)
        // And what it took of their salary advances, after the debts (§7.5, step 5b).
        const advances = Number(settlement.salaryAdvanceTakenAmount)
        const expenses = Number(settlement.expenseReimbursementAmount ?? 0)
        const custody = Number(settlement.custodyOwedAmount ?? 0)
        const owed = Number(settlement.salaryAdvanceOwedAmount)
        const payable = net - recovered - advances

        const direction = payable > 0
            ? `The company owes you ${payable.toFixed(2)}.`
            : payable < 0
                ? `${Math.abs(payable).toFixed(2)} is owed to the company.`
                : `Nothing is outstanding.`

        const outcome = await sendPlainEmail(
            settlement.user.email,
            `Final settlement — ${settlement.company.name}`,
            [
                `Hello ${name},`,
                ``,
                `Here is your final settlement.`,
                ``,
                `Earned for the final month: ${Number(settlement.earnedAmount).toFixed(2)}`,
                `Already paid for that month: ${Number(settlement.paidAmount).toFixed(2)}`,
                // The month's bonuses and deductions, as it took them (LATER_CHANGES_PLAN.md §7.47).
                ...settlementAdjustmentsOf(settlement.adjustments).map(a =>
                    `${a.type === "BONUS" ? "Plus" : "Less"} ${a.reason?.trim() || (a.type === "BONUS" ? "bonus" : "deduction")}: ${a.amount.toFixed(2)}`),
                ...(Number(settlement.carriedAmount ?? 0) > 0 ? [`Plus what is already owed from that month's payslip: ${Number(settlement.carriedAmount).toFixed(2)}`] : []),
                // Each payroll deduction it took, by the days worked (LATER_CHANGES_PLAN.md §7.12, step 9c).
                ...deductionsOf(settlement.payrollDeductions).map(l => `Less ${deductionWords(l)}: ${l.amount.toFixed(2)}`),
                ...(expenses > 0 ? [`Approved expense reimbursements: ${expenses.toFixed(2)}`] : []),
                ...(custody > 0 ? [`Custody the company owes you: ${custody.toFixed(2)}`] : []),
                // Named, not silently netted. Somebody whose final payment is
                // smaller than they expected is owed the line that explains it.
                ...(recovered > 0 ? [`Less amounts you already owed: ${recovered.toFixed(2)}`] : []),
                ...(advances > 0 ? [`Less your salary advances: ${advances.toFixed(2)}`] : []),
                direction,
                ...(owed > 0 ? [`${owed.toFixed(2)} of your salary advances stays owed.`] : []),
                ``,
                settlement.company.name,
            ].join("\n"),
        )

        if (outcome === "SENT") {
            await prisma.$transaction(async tx => {
                await tx.finalSettlement.update({
                    where: { id: settlementId },
                    data: { emailedAt: new Date() },
                })
                const { AuditLogService } = await import("./audit-log.service")
                await AuditLogService.log("RESEND_SETTLEMENT", "USER", settlement.userId, {
                    tx, ...loggedAs(session?.user), details: { companyId: settlement.companyId, name, settlementId },
                })
            })
        }

        return { outcome }
    }

    /**
     * The register as an Excel file, in the language of the page it's
     * downloaded from (lib/payroll-file.ts): what the month's payslips hold,
     * with each person's deductions named as their payslip names them.
     */
    static async exportFile(companyId: string, year: number, month: number, locale: Locale) {
        const run = await prisma.payrollRun.findUnique({
            where: { companyId_month_year: { companyId, month, year } },
            include: {
                payslips: {
                    orderBy: { createdAt: "asc" },
                    include: {
                        user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true } },
                        lines: { where: { kind: "DEDUCTION" }, orderBy: { sortOrder: "asc" } },
                    },
                },
            },
        })
        if (!run) throw new Error("RUN_NOT_FOUND")

        const [{ buildPayrollFile }, { leaveRefs, leaveTaken }, { filterTimeZone }] = await Promise.all([
            import("@/lib/payroll-file"), import("./day-off-salary"), import("./filter-zone"),
        ])
        // Which days each deduction for leave is for, as the payslip itself says them (LATER_CHANGES_PLAN.md §7.68).
        const leaveOf = await leaveTaken(prisma, leaveRefs(run.payslips.flatMap(p => p.lines)), run.approvedAt)

        return {
            filename: `payroll_${year}-${String(month).padStart(2, "0")}_${run.status.toLowerCase()}_${locale}.xlsx`,
            body: await buildPayrollFile({
                locale,
                timeZone: await filterTimeZone(companyId),
                people: run.payslips.map(p => ({
                    user: p.user,
                    daysPaid: p.daysPaid,
                    earnings: Number(p.earningsAmount),
                    deductions: Number(p.deductionsAmount),
                    net: Number(p.netAmount),
                    carried: Number(p.carriedAmount),
                    excluded: p.excluded,
                    exclusionReason: p.exclusionReason,
                    emailedAt: p.emailedAt,
                    deductionLines: p.lines.map(l => ({
                        label: l.label,
                        source: l.source,
                        sourceId: l.sourceId,
                        adjustmentDays: l.adjustmentDays == null ? null : Number(l.adjustmentDays),
                        leave: l.source === "DAY_OFF" ? leaveOf({ sourceId: l.sourceId, year, month, amount: 0 }).leave : null,
                        amount: Number(l.amount),
                    })),
                })),
            }),
        }
    }
}
