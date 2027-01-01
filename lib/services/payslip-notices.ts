import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { toDateString } from "@/lib/attendance/calendar"
import { monthKeyOf } from "@/lib/payroll-period"
import { withoutRequestId } from "@/lib/payslip-line-label"
import { leaveRefs, leaveTaken, type LeaveTakenReader } from "./day-off-salary"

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
    id: true, userId: true, excluded: true, earningsAmount: true, deductionsAmount: true, netAmount: true, carriedAmount: true, daysPaid: true,
    lines: { select: { kind: true, label: true, amount: true, adjustmentDays: true, source: true, sourceId: true } },
} as const
type Read = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_READ }>

/** And its month, whose attendance days and leave each shows, as app/api/payslips/[id] sends them (Codex on PR 685). */
type Month = Pick<Prisma.PayrollRunGetPayload<object>, "year" | "month" | "attendanceIncluded" | "periodStart" | "periodEnd" | "approvedAt">
const periodShown = (run: Month) => (run.attendanceIncluded && run.periodStart && run.periodEnd ? [toDateString(run.periodStart), toDateString(run.periodEnd)] : null)

/** What the month keeps of each payslip as its approval is rolled back, by whose it is: its id, which a notice opens, and its mark. */
type Kept = Record<string, { id: string; mark: string }>
const keptOf = (before: unknown): Kept | null => (before && typeof before === "object" && !Array.isArray(before) ? before as Kept : null)

/** One payslip's mark: the same wherever it says the same, whatever order its lines were read in. */
export function payslipMark(payslip: Read, run: Month, leaveOf: LeaveTakenReader): string {
    const money = (n: unknown) => Number(n).toFixed(2)
    const lines = payslip.lines.map(l => JSON.stringify([
        l.kind, l.source, l.source === "DAY_OFF" ? withoutRequestId(l.label) : l.label, money(l.amount), l.adjustmentDays === null ? null : money(l.adjustmentDays),
        // The days of leave it's for, never its request.
        l.source === "DAY_OFF" ? leaveOf({ sourceId: l.sourceId, year: run.year, month: run.month, amount: 0 }).leave : null,
    ])).sort()
    const said = [payslip.userId, money(payslip.earningsAmount), money(payslip.deductionsAmount), money(payslip.netAmount), money(payslip.carriedAmount), payslip.daysPaid, lines, periodShown(run)]
    return createHash("sha256").update(JSON.stringify(said)).digest("hex")
}

const leaveIn = (db: Prisma.TransactionClient, payslips: readonly Read[], run: Month) => leaveTaken(db, leaveRefs(payslips.flatMap(p => p.lines)), run.approvedAt)

/** What the month keeps of its payslips, as its approval is rolled back: read before anything of it is undone. */
export async function keepPayslips(db: Prisma.TransactionClient, payslips: readonly Read[], run: Month): Promise<Kept> {
    const leaveOf = await leaveIn(db, payslips, run)
    return Object.fromEntries(payslips.map(p => [p.userId, { id: p.id, mark: payslipMark(p, run, leaveOf) }]))
}

/** The ids of the payslips it kept, by whose each is: a draft written without somebody for a while doesn't lose theirs (Codex on PR 685). */
export const keptIds = (before: unknown): [string, string][] => Object.entries(keptOf(before) ?? {}).map(([userId, kept]) => [userId, kept.id])

/** Who is told which, as a month is approved. `before` is what its last rollback kept, null on a month never rolled back. */
export function payslipNews<P extends Read>(payslips: readonly P[], before: unknown, markOf: (payslip: P) => string): { ready: P[]; amended: P[] } {
    const issued = payslips.filter(p => !p.excluded), kept = keptOf(before)
    if (!kept) return { ready: issued, amended: [] }
    const had = (p: P) => Object.hasOwn(kept, p.userId)
    return { ready: issued.filter(p => !had(p)), amended: issued.filter(p => had(p) && kept[p.userId].mark !== markOf(p)) }
}

/** Tells them, in the transaction that approved it. Each opens their own payslip. */
export async function tellPayslips(tx: Prisma.TransactionClient, run: Month & { payslips: readonly Read[] }, before: unknown): Promise<void> {
    const leaveOf = await leaveIn(tx, run.payslips, run)
    const { ready, amended } = payslipNews(run.payslips, before, p => payslipMark(p, run, leaveOf))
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
