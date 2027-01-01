import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { managesCompany } from "@/lib/payroll-scope"
import { withoutRequestId } from "@/lib/payslip-line-label"
import { leaveRefs, leaveTaken } from "@/lib/services/day-off-salary"

/**
 * One payslip, as the document needs it.
 *
 * Three people may read it and the rules differ. A manager of that company
 * always may. The person it belongs to may only if their company has turned
 * payslips on — the switch defaults off, and a payslip is the single most
 * sensitive thing this app holds about somebody, so it is checked here rather
 * than assumed from the fact that a page rendered.
 *
 * Nobody else, including a manager at another company, which is why this reads
 * the payslip's own company rather than trusting the session's.
 */
export const GET = withStandardHandler(async (req, session, _json, { params }) => {
    const payslip = await prisma.payslip.findUnique({
        where: { id: params.id },
        include: {
            lines: { orderBy: { sortOrder: "asc" } },
            user: { select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true, companyId: true } },
            payrollRun: {
                select: {
                    month: true, year: true, status: true, payrollDay: true, paidAt: true, approvedAt: true,
                    // Which days its attendance counts (LATER_CHANGES_PLAN.md §7.10, PR 430).
                    attendanceIncluded: true, periodStart: true, periodEnd: true,
                    company: { select: { id: true, name: true, nameAr: true, logoUrl: true, payslipsVisible: true } },
                },
            },
        },
    })

    if (!payslip) return ApiResponse.notFound("Payslip not found")

    const company = payslip.payrollRun.company
    const isManager = managesCompany(session.user, "payroll.view", company.id)
    const isOwner = session.user.id === payslip.userId

    // A draft's is nobody's own yet, one whose approval was rolled back included (§7.85).
    if (!isManager && !(isOwner && company.payslipsVisible && payslip.payrollRun.status !== "DRAFT")) {
        // Deliberately the same answer for "not yours" and "your company has
        // payslips switched off". Distinguishing them tells an employee that a
        // payslip exists for them, which is the thing the switch is off to
        // avoid saying.
        return ApiResponse.forbidden("Access denied")
    }

    // Which days each deduction for leave is for: said on its line, never its request's id (LATER_CHANGES_PLAN.md §7.68).
    const { month, year } = payslip.payrollRun
    // As it was approved: a contract ended since doesn't change what it says (§7.70).
    const leaveOf = await leaveTaken(prisma, leaveRefs(payslip.lines), payslip.payrollRun.approvedAt)

    return ApiResponse.success({
        id: payslip.id,
        // In both languages, named on the document in the page's (PR 417).
        person: {
            firstName: payslip.user.firstName,
            lastName: payslip.user.lastName,
            firstNameAr: payslip.user.firstNameAr,
            lastNameAr: payslip.user.lastNameAr,
            email: payslip.user.email,
        },
        company: { name: company.name, nameAr: company.nameAr, logoUrl: company.logoUrl },
        period: { month: payslip.payrollRun.month, year: payslip.payrollRun.year },
        // The days its attendance counts, where the payslip carried attendance: its period, not its month (PR 430).
        attendancePeriod: payslip.payrollRun.attendanceIncluded && payslip.payrollRun.periodStart && payslip.payrollRun.periodEnd
            ? { from: payslip.payrollRun.periodStart.toISOString().slice(0, 10), to: payslip.payrollRun.periodEnd.toISOString().slice(0, 10) }
            : null,
        status: payslip.payrollRun.status,
        paidAt: payslip.payrollRun.paidAt,
        daysPaid: payslip.daysPaid,
        excluded: payslip.excluded,
        exclusionReason: payslip.exclusionReason,
        earnings: Number(payslip.earningsAmount),
        deductions: Number(payslip.deductionsAmount),
        net: Number(payslip.netAmount),
        carried: Number(payslip.carriedAmount),
        emailedAt: payslip.emailedAt,
        lines: payslip.lines.map(l => ({
            kind: l.kind,
            label: l.source === "DAY_OFF" ? withoutRequestId(l.label) : l.label,
            // Where it came from, so the page names Nizmo's own lines in its
            // language (LATER_CHANGES_PLAN.md §7.12, PR 440).
            source: l.source,
            sourceId: l.sourceId,
            amount: Number(l.amount),
            adjustmentDays: l.adjustmentDays == null ? null : Number(l.adjustmentDays),
            leave: l.source === "DAY_OFF" ? leaveOf({ sourceId: l.sourceId, year, month, amount: 0 }).leave : null,
        })),
    })
})
