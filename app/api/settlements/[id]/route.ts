import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { managesCompany } from "@/lib/payroll-scope"
import { deductionsOf } from "@/lib/payroll-deductions"
import { settlementAdjustmentsOf } from "@/lib/payslip-line-label"

/**
 * One final settlement, as the statement needs it.
 *
 * Managers only, and not because it is more sensitive than a payslip — because
 * the person it is about has left, and an ended contract blocks login. There is
 * nobody else who could be asking. HR prints it or sends it again; that was
 * decided rather than assumed, and building a self-service route for accounts
 * that cannot sign in would be building for nobody.
 */
export const GET = withStandardHandler(async (req, session, _json, { params }) => {
    const settlement = await prisma.finalSettlement.findUnique({
        where: { id: params.id },
        include: {
            user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, email: true } },
            company: { select: { id: true, name: true, nameAr: true, logoUrl: true } },
        },
    })

    if (!settlement) return ApiResponse.notFound("Settlement not found")

    if (!managesCompany(session.user, "settlements.view", settlement.companyId)) {
        return ApiResponse.forbidden("Access denied")
    }

    const net = Number(settlement.netAmount)

    return ApiResponse.success({
        id: settlement.id,
        // In both languages, named on the document in the page's (PR 417).
        person: {
            firstName: settlement.user.firstName,
            lastName: settlement.user.lastName,
            firstNameAr: settlement.user.firstNameAr,
            lastNameAr: settlement.user.lastNameAr,
            email: settlement.user.email,
        },
        company: { name: settlement.company.name, nameAr: settlement.company.nameAr, logoUrl: settlement.company.logoUrl },
        lastWorkingDay: settlement.lastWorkingDay,
        earned: Number(settlement.earnedAmount),
        paid: Number(settlement.paidAmount),
        // Attendance after the leaving month's payroll closed, in the net (LATER_CHANGES_PLAN.md §7.10, PR 430).
        attendance: Number(settlement.attendanceAmount),
        // Each payroll deduction it took, by the days worked, before the net (§7.12, step 9c).
        payrollDeductions: deductionsOf(settlement.payrollDeductions),
        expenseReimbursement: Number(settlement.expenseReimbursementAmount ?? 0),
        // Custody the company owed them, paid with it (LATER_CHANGES_PLAN.md §7.42).
        custodyOwed: Number(settlement.custodyOwedAmount ?? 0),
        // The month's bonuses and deductions, as it took them (§7.47).
        adjustments: settlementAdjustmentsOf(settlement.adjustments),
        carried: Number(settlement.carriedAmount ?? 0),
        net,
        debtRecovered: Number(settlement.debtRecoveredAmount),
        // What it took of their salary advances, after the debts, and what stays owed on them (§7.5, step 5b).
        salaryAdvancesTaken: Number(settlement.salaryAdvanceTakenAmount),
        salaryAdvancesOwed: Number(settlement.salaryAdvanceOwedAmount),
        // What actually moves. Kept separate from net so the document's own
        // arithmetic — earned, less paid, is net — still adds up in front of
        // the person reading it.
        payable: net - Number(settlement.debtRecoveredAmount) - Number(settlement.salaryAdvanceTakenAmount),
        // Derived here, once, rather than in each place that renders it. A
        // statement whose figure and whose wording could disagree is the one
        // thing this document must never be.
        direction: net > 0 ? 'COMPANY_OWES' : net < 0 ? 'PERSON_OWES' : 'SETTLED',
        status: settlement.status,
        dueDate: settlement.dueDate,
        reason: settlement.reason,
        emailedAt: settlement.emailedAt,
    })
})
