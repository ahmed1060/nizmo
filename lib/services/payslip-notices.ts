import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { toDateString } from "@/lib/attendance/calendar"
import { monthKeyOf } from "@/lib/payroll-period"
import { withoutRequestId } from "@/lib/payslip-line-label"

/**
 * Telling each employee about their payslip as its month is approved
 * (LATER_CHANGES_PLAN.md §7.85): ready the first time, and after a rollback
 * only those whose payslip changed, that it was amended. Never the amount,
 * and nobody where the company doesn't show payslips to its employees.
 *
 * What changed is known by a mark of each payslip, kept on the month as its
 * approval is rolled back: a hash of what it said, never a figure of it.
 */

/** What of a payslip its employee reads. */
export const PAYSLIP_READ = {
    userId: true, earningsAmount: true, deductionsAmount: true, netAmount: true, carriedAmount: true, daysPaid: true,
    lines: { select: { kind: true, label: true, amount: true, adjustmentDays: true, source: true } },
} as const
type Read = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_READ }>

/** And what each shows of its month: the days its attendance counts, as app/api/payslips/[id] sends them (Codex on PR 685). */
type Month = Pick<Prisma.PayrollRunGetPayload<object>, "attendanceIncluded" | "periodStart" | "periodEnd">
const periodShown = (run: Month) => (run.attendanceIncluded && run.periodStart && run.periodEnd ? [toDateString(run.periodStart), toDateString(run.periodEnd)] : null)

/** One payslip's mark: the same wherever it says the same, whatever order its lines were read in. */
export function payslipMark(payslip: Read, run: Month): string {
    const money = (n: unknown) => Number(n).toFixed(2)
    const lines = payslip.lines.map(l => JSON.stringify([
        l.kind, l.source, l.source === "DAY_OFF" ? withoutRequestId(l.label) : l.label, money(l.amount), l.adjustmentDays === null ? null : money(l.adjustmentDays),
    ])).sort()
    const said = [payslip.userId, money(payslip.earningsAmount), money(payslip.deductionsAmount), money(payslip.netAmount), money(payslip.carriedAmount), payslip.daysPaid, lines, periodShown(run)]
    return createHash("sha256").update(JSON.stringify(said)).digest("hex")
}

/** Every payslip's mark by whose it is, for the month to keep as its approval is rolled back. */
export const payslipMarks = (payslips: readonly Read[], run: Month): Record<string, string> => Object.fromEntries(payslips.map(p => [p.userId, payslipMark(p, run)]))

/** Who is told which, as a month is approved. `before` is what its last rollback kept, null on a month never rolled back. */
export function payslipNews<P extends Read & { excluded: boolean }>(payslips: readonly P[], run: Month, before: unknown): { ready: P[]; amended: P[] } {
    const issued = payslips.filter(p => !p.excluded)
    if (!before || typeof before !== "object" || Array.isArray(before)) return { ready: issued, amended: [] }
    const marks = before as Record<string, unknown>
    const had = (p: P) => Object.hasOwn(marks, p.userId)
    return { ready: issued.filter(p => !had(p)), amended: issued.filter(p => had(p) && marks[p.userId] !== payslipMark(p, run)) }
}

/** Tells them, in the transaction that approved it. Each opens their own payslip. */
export async function tellPayslips(
    tx: Prisma.TransactionClient, run: Month & { year: number; month: number; payslips: readonly (Read & { id: string; excluded: boolean })[] }, before: unknown,
): Promise<void> {
    const { ready, amended } = payslipNews(run.payslips, run, before)
    const told = [...ready.map(p => ({ p, type: "PAYSLIP_READY", key: "notice_payslip_ready" as const })), ...amended.map(p => ({ p, type: "PAYSLIP_AMENDED", key: "notice_payslip_amended" as const }))]
    if (told.length === 0) return
    // Somebody who has left can't sign in to read it.
    const here = new Set((await tx.user.findMany({
        where: { id: { in: told.map(({ p }) => p.userId) }, status: { notIn: ["ARCHIVED", "DELETED"] } }, select: { id: true },
    })).map(u => u.id))
    const { NotificationService } = await import("./notification.service")
    for (const { p, type, key } of told) {
        if (here.has(p.userId)) await NotificationService.notifyMany([p.userId], type, { key, params: { month: { month: monthKeyOf(run.year, run.month) } } }, p.id, tx)
    }
}
