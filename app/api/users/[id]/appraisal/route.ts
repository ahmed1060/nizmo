import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { prisma } from "@/lib/prisma"
import { isPeriod, OPENING_PERIOD } from "@/lib/appraisal-period"
import { can } from "@/lib/permissions/can"
import { verifyResourceAccess } from "@/lib/security"
import { AppraisalService } from "@/lib/services/appraisal.service"

/**
 * A person's performance over the period picked (LATER_CHANGES_PLAN.md §7.38,
 * §7.72), their page's card. Null where there's no card: the company's
 * appraisal is off, or its viewer may see the person but not their
 * performance (AppraisalService.maySee).
 */
export const GET = withStandardHandler(async (req, session, json, { params }) => {
    const userId: string = params.id
    // Someone else's is on a page only whoever sees employees opens (GET /api/users asks the same).
    if (session.user.id !== userId && (!can(session.user, "employees.view") || !await verifyResourceAccess(session, userId, "USER"))) return ApiResponse.forbidden()
    const person = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, companyId: true, teamLeaderId: true } })
    // A Super Admin's own page has no performance on it.
    if (!person) return ApiResponse.success({ appraisal: null })
    const period = new URL(req.url).searchParams.get("period")
    return ApiResponse.success({ appraisal: await AppraisalService.profile(session.user, person, isPeriod(period) ? period : OPENING_PERIOD) })
})
