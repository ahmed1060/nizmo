import { ApiResponse } from "@/lib/api-response"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isValidCronRequest } from "@/lib/cron-auth"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { JobHeartbeatService } from "@/lib/services/job-heartbeat.service"
import { postDueClientFees } from "@/lib/services/client-fee.service"

// Recurring client fees (LATER_CHANGES_PLAN.md §7.61): every approved schedule
// whose day has come adds its fee to the client's account, once per day.
// It runs just after midnight Cairo time; each company's own day decides.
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

        const posted = await JobHeartbeatService.run("client-fees", () => postDueClientFees())
        return ApiResponse.success({ posted })
    } catch (error: any) {
        if (isNextInternalError(error)) throw error
        console.error('Client fees cron failed:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/cron/client-fees', method: 'GET', superAdminId })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref), 500)
    }
}
