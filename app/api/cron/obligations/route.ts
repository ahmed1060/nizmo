import { ApiResponse } from "@/lib/api-response"
import { ObligationService } from "@/lib/services/obligation.service"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isValidCronRequest } from "@/lib/cron-auth"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { JobHeartbeatService } from "@/lib/services/job-heartbeat.service"

/**
 * Advances recurring obligations: closes the one that just came due and opens
 * the next occurrence. Then reminds the people on each obligation due within a
 * day, once (LATER_CHANGES_PLAN.md §7.34, 34c).
 *
 * New, because this had no trigger at all. It was called from
 * CronService.dailyCheck(), which nothing has ever invoked — so every other job
 * in that function had quietly grown its own route over time and this one never
 * did. A DAILY obligation has therefore never recurred in production.
 *
 * GET, not POST: Vercel Cron always dispatches with GET.
 */
export async function GET(req: Request) {
    let superAdminId: string | null = null
    try {
        const session = await getServerSession(authOptions)
        const isCron = isValidCronRequest(req)
        const isSuperAdmin = session?.user?.role === 'SUPER_ADMIN'
        if (isSuperAdmin) superAdminId = session!.user.id

        if (!isCron && !isSuperAdmin) {
            return ApiResponse.unauthorized("Unauthorized")
        }

        // The repeats first, then the reminders, so a repeat just made and due within a day is reminded too (LATER_CHANGES_PLAN.md §7.34, 34c).
        const result = await JobHeartbeatService.run("obligations", async () => {
            const created = await ObligationService.processRecurrentObligations()
            const reminded = await ObligationService.remindDue()
            return { created, reminded }
        })
        return ApiResponse.success({ ...result, checkedAt: new Date().toISOString() })
    } catch (error: any) {
        if (isNextInternalError(error)) throw error
        console.error('Recurring obligations cron failed:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/cron/obligations', method: 'GET', superAdminId })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref), 500)
    }
}
