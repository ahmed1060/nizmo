import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { CompanyReportService } from "@/lib/services/company-report.service"

/**
 * Whether one's own company reports are emailed to them (LATER_CHANGES_PLAN.md
 * §7.73), for the switch on their profile: null for whoever the reports don't
 * go to, who has no switch.
 */
export const GET = withStandardHandler(async (_req, session) =>
    ApiResponse.success({ on: await CompanyReportService.reads(session.user) ? await CompanyReportService.emails(session.user.id) : null }))

export const PUT = withStandardHandler(async (_req, session, json) => {
    if (typeof json?.on !== "boolean") return ApiResponse.badRequest("Invalid email preference")
    if (!await CompanyReportService.reads(session.user)) return ApiResponse.forbidden()
    await CompanyReportService.setEmails(session.user.id, json.on)
    return ApiResponse.success({ on: json.on })
})
