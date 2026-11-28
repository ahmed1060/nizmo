import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { can } from "@/lib/permissions/can"
import { verifyResourceAccess } from "@/lib/security"
import { sessionHasModule } from "@/lib/features/require"
import { SalaryAdvanceService } from "@/lib/services/salary-advance.service"

/**
 * A person's salary advances being paid back and repaid (LATER_CHANGES_PLAN.md
 * §7.5, step 4; DESIGN.md §5.5, Paying back a salary advance), their profile's
 * card. Asked what their salary is asked (lib/profile-access.ts), as their
 * payroll deductions' card is: read by whoever sees salaries over them, and
 * on one's own. Never an Admin's, whose pay isn't on the profile, and only
 * where the company's package has Payroll. It says whether its viewer may
 * settle them early and move their installments (§7.5, step 5a, PR 454).
 */

/** Whose pay is on the profile: an employee's or a Team Leader's. */
const PAID = ["EMPLOYEE", "TEAM_LEADER"]

export const GET = withStandardHandler(async (req, session, json, { params }) => {
    const userId: string = params.id
    if (!sessionHasModule(session, "PAYROLL")) return ApiResponse.forbidden()
    const person = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, companyId: true, teamLeaderId: true, role: true } })
    if (!person) return ApiResponse.notFound("User not found")
    if (!PAID.includes(person.role)) return ApiResponse.forbidden()
    if (session.user.id !== userId) {
        const target = { companyId: person.companyId, userId: person.id, teamLeaderId: person.teamLeaderId }
        if (!can(session.user, "salary.view") || !can(session.user, "salary.view", target)) return ApiResponse.forbidden()
        if (!await verifyResourceAccess(session, userId, "USER", "salary.view")) return ApiResponse.forbidden()
    }
    // Never on one's own, nor the Super Admin, as the service refuses them (SalaryAdvanceManageService).
    const manage = session.user.role !== "SUPER_ADMIN" && session.user.id !== userId && can(session.user, "salary_advances.manage", { companyId: person.companyId, userId: person.id })
    return ApiResponse.success({ ...await SalaryAdvanceService.balance(userId), manage })
})
