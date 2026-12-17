import { ApiResponse } from "@/lib/api-response"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isValidCronRequest } from "@/lib/cron-auth"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { JobHeartbeatService } from "@/lib/services/job-heartbeat.service"
import { RatingService } from "@/lib/services/rating.service"
import { sweepRatingsWaiting } from "@/lib/services/work-notices"

// The morning's Rate later reminders (LATER_CHANGES_PLAN.md §7.6): each is
// sent once, if the work is still waiting for its rating. Rate later is gone
// (§7.56), so this only sends those asked for before then.
//
// Then everything waiting for its rating: whoever may rate it and hasn't been
// told is told, and reminded once two days on (lib/services/work-notices.ts),
// whether or not they asked to rate it later.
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

        const sent = await JobHeartbeatService.run("ratings", async () => (await RatingService.remind()) + (await sweepRatingsWaiting()))
        return ApiResponse.success({ sent })
    } catch (error: any) {
        if (isNextInternalError(error)) throw error
        console.error('Rating reminder cron failed:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/cron/ratings', method: 'GET', superAdminId })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref), 500)
    }
}
