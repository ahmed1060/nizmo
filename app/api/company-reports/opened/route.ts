import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CompanyReportService } from "@/lib/services/company-report.service"

/** They opened the week's report, or the month's (LATER_CHANGES_PLAN.md §7.73): their own copies alone, so its red dot goes on every device of theirs. */
export const POST = withStandardHandler(async (_req, session, json) => {
    const kind = json?.kind
    if (kind !== "WEEKLY" && kind !== "MONTHLY") return ApiResponse.badRequest("Invalid action")
    const { id, companyId } = session.user
    if (!companyId || !await CompanyReportService.reads(session.user)) return ApiResponse.forbidden()
    await CompanyReportService.opened(companyId, id, kind)
    return ApiResponse.success({ opened: true })
})
