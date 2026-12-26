import { ApiResponse } from "@/lib/api-response"
import { getServerSession } from "next-auth"
import { appOrigin } from "@/lib/app-origin"
import { authOptions } from "@/lib/auth"
import { isValidCronRequest } from "@/lib/cron-auth"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { sendCompanyReports } from "@/lib/services/company-report-send.service"
import { JobHeartbeatService } from "@/lib/services/job-heartbeat.service"

export const maxDuration = 60

// The company reports (LATER_CHANGES_PLAN.md §7.73): each company's goes out
// on the day it's due, at 05:00 UTC, 7 in the morning in Cairo and 8 in summer.
// Each person is sent each once, however many times this runs.
//
// GET, not POST: Vercel Cron always dispatches with GET. A Super Admin can
// trigger it by hand at the same URL.
export async function GET(req: Request) {
    let superAdminId: string | null = null
    try {
        const isCron = isValidCronRequest(req)
        const session = await getServerSession(authOptions)
        const isSuperAdmin = session?.user?.role === 'SUPER_ADMIN'
        if (isSuperAdmin) superAdminId = session!.user.id
        if (!isCron && !isSuperAdmin) return ApiResponse.unauthorized("Unauthorized")

        const sent = await JobHeartbeatService.run("company-reports", () => sendCompanyReports(appOrigin(req.url)))
        return ApiResponse.success(sent)
    } catch (error: any) {
        if (isNextInternalError(error)) throw error
        console.error('Company reports cron failed:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/cron/company-reports', method: 'GET', superAdminId })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref), 500)
    }
}
