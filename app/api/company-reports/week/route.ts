import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CompanyReportService } from "@/lib/services/company-report.service"
import { weekReport } from "@/lib/services/company-report-week.service"

/**
 * The week's company report (LATER_CHANGES_PLAN.md §7.73), for the button on
 * Home: only for whoever the report goes to, about their own company, and
 * each part only as far as they may see.
 */
export const GET = withStandardHandler(async (_req, session) => {
    const { companyId } = session.user
    if (!companyId || !await CompanyReportService.reads(session.user)) return ApiResponse.forbidden()
    return ApiResponse.success(await weekReport({ ...session.user, companyId }))
})
