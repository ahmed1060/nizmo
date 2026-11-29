import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { toMinor } from "@/lib/payroll"
import { dueInstallment, installmentOfLabel, isOwed, SALARY_ADVANCE_SOURCE, type AdvanceInstallment } from "@/lib/salary-advance-repay"

/**
 * Paying back a salary advance (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance), as a month's payroll does it: which
 * installments it takes (lib/salary-advance-repay.ts), the ones an approved
 * month kept, and counting them on each salary advance when it's approved.
 */

type Db = Prisma.TransactionClient | typeof prisma

/** Each person's, in the order of their lines. */
function byPerson(list: { userId: string; installment: AdvanceInstallment }[]): Map<string, AdvanceInstallment[]> {
    const out = new Map<string, AdvanceInstallment[]>()
    for (const { userId, installment } of list) out.set(userId, [...(out.get(userId) ?? []), installment])
    return out
}

export class SalaryAdvanceRepayService {
    /**
     * The installments a month's payroll takes, by person: of each salary
     * advance approved and not repaid whose first month has come, the next one
     * not taken yet, none before the month it's moved to, and all that's left
     * where it's settled early by payroll (§7.5, step 5a, PR 454). The one
     * approved first comes first. Read through the caller's transaction where
     * it has one: approval's, holding them.
     */
    static async dueIn(companyId: string, year: number, month: number, db: Db = prisma): Promise<Map<string, AdvanceInstallment[]>> {
        const rows = await db.salaryAdvance.findMany({
            where: {
                companyId, status: "APPROVED", repaidAt: null,
                OR: [{ firstYear: { lt: year } }, { firstYear: year, firstMonth: { lte: month } }],
            },
            orderBy: [{ decidedAt: "asc" }, { id: "asc" }],
            select: {
                id: true, userId: true, amount: true, months: true, firstYear: true, firstMonth: true, installmentsPaid: true,
                movedYear: true, movedMonth: true, settleBy: true, atEnd: true, user: { select: { status: true } },
            },
        })
        const due: { userId: string; installment: AdvanceInstallment }[] = []
        for (const r of rows) {
            const installment = dueInstallment({
                id: r.id, amountMinor: toMinor(r.amount.toString()), months: r.months, taken: r.installmentsPaid,
                first: { year: r.firstYear, month: r.firstMonth },
                moved: r.movedYear !== null && r.movedMonth !== null ? { year: r.movedYear, month: r.movedMonth } : null,
                rest: r.settleBy === "PAYROLL",
                // Owed, as the card says: taken by a final settlement, in full or in part, or kept once their contract
                // has ended. No payroll takes it, the month they left in included, as payroll lists them for it
                // (§7.5, step 5b; Codex review on PR 455).
                stopped: isOwed({ repaid: false, atEnd: r.atEnd ? { way: r.atEnd } : null, ended: r.user.status === "ARCHIVED" }),
            }, { year, month })
            if (installment) due.push({ userId: r.userId, installment })
        }
        return byPerson(due)
    }

    /**
     * The installments an approved month took, as its payslips keep them: the
     * Payroll page works an approved month out again, and the count on each
     * salary advance has moved on since.
     */
    static async keptIn(runId: string, db: Db = prisma): Promise<Map<string, AdvanceInstallment[]>> {
        const lines = await db.payslipLine.findMany({
            where: { source: SALARY_ADVANCE_SOURCE, payslip: { payrollRunId: runId } },
            orderBy: { sortOrder: "asc" },
            select: { label: true, amount: true, sourceId: true, payslip: { select: { userId: true } } },
        })
        const kept: { userId: string; installment: AdvanceInstallment }[] = []
        for (const line of lines) {
            const of = installmentOfLabel(line.label)
            if (!of || !line.sourceId) continue
            kept.push({ userId: line.payslip.userId, installment: { advanceId: line.sourceId, number: of.number, ...(of.to ? { to: of.to } : {}), of: of.of, amountMinor: toMinor(line.amount.toString()) } })
        }
        return byPerson(kept)
    }

    /**
     * Holds the company's salary advances being paid back, for an approval's
     * transaction, before it works the month out: two months approved at once
     * take them one after the other, so they can't take the same installment.
     * In one order, so two holding them never wait for each other.
     */
    static async hold(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
        await tx.$queryRaw`SELECT id FROM "SalaryAdvance" WHERE "companyId" = ${companyId} AND status = 'APPROVED' AND "repaidAt" IS NULL ORDER BY id FOR UPDATE`
    }

    /**
     * Counts each installment an approved month's payslips took on its salary
     * advance, and the last marks it repaid. Driven off the lines, as debt
     * recovery is, so the payslip and the count can't disagree. Each must be
     * the next one not taken: one that isn't undoes the approval, as it would
     * be taken twice or skipped. A line for all that's left counts them all,
     * and only on one settled early by payroll (§7.5, step 5a, PR 454).
     */
    static async count(tx: Prisma.TransactionClient, payslips: { excluded: boolean; lines: { source: string; sourceId: string | null; label: string }[] }[]): Promise<{ installments: number; repaid: number }> {
        let installments = 0, repaid = 0
        for (const payslip of payslips) {
            if (payslip.excluded) continue
            for (const line of payslip.lines) {
                if (line.source !== SALARY_ADVANCE_SOURCE || !line.sourceId) continue
                const of = installmentOfLabel(line.label)
                if (!of) throw new Error("SALARY_ADVANCE_INSTALLMENT_UNREADABLE")
                const to = of.to ?? of.number
                const last = to === of.of
                const { count } = await tx.salaryAdvance.updateMany({
                    where: { id: line.sourceId, status: "APPROVED", repaidAt: null, installmentsPaid: of.number - 1, months: of.of, ...(of.to ? { settleBy: "PAYROLL" as const } : {}) },
                    data: { installmentsPaid: to, ...(last ? { repaidAt: new Date() } : {}) },
                })
                if (count !== 1) throw new Error("SALARY_ADVANCE_INSTALLMENT_CHANGED")
                installments += to - of.number + 1
                if (last) repaid++
            }
        }
        return { installments, repaid }
    }
}
