import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CompanyReportService } from "@/lib/services/company-report.service"
import { monthReport } from "@/lib/services/company-report-month.service"

/** The month's company report (LATER_CHANGES_PLAN.md §7.73), to whoever the week's is for, and as far as they may see. */
export const GET = withStandardHandler(async (_req, session) => {
    const { companyId } = session.user
    if (!companyId || !await CompanyReportService.reads(session.user)) return ApiResponse.forbidden()
    return ApiResponse.success(await monthReport({ ...session.user, companyId }))
})
