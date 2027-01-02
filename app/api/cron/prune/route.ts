import { ApiResponse } from "@/lib/api-response"
import { MaintenanceService } from "@/lib/services/maintenance.service"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isValidCronRequest } from "@/lib/cron-auth"
import { AuditLogService } from "@/lib/services/audit-log.service"
import { isNextInternalError } from "@/lib/next-internal-error"
import { JobHeartbeatService } from "@/lib/services/job-heartbeat.service"
import { AttendanceChallengeService } from "@/lib/services/attendance-challenge.service"
import { sweepExpiredCounts } from "@/lib/sign-in-lock"
import { UserService } from "@/lib/services/user.service"
import { sweepClientPortalPreviews } from "@/lib/services/client-portal-preview.service"
import { TerminalFirstContactService } from "@/lib/services/terminal-first-contact.service"
import { RefusedScanService } from "@/lib/services/refused-scan.service"
import { CompanyReportService } from "@/lib/services/company-report.service"
import { AttendancePunchRetentionService } from "@/lib/services/attendance-punch-retention.service"

// F-18: pruneOldLogs/pruneOldNotifications existed already (used by the
// manual maintenance-page buttons) but nothing scheduled them, so audit
// rows and notifications only ever accumulated. Scheduled here alongside
// the other cron jobs in vercel.json.
//
// GET, not POST: Vercel Cron always dispatches with GET. Admins can still
// trigger this manually (via session auth) by visiting/fetching the same URL.
export async function GET(req: Request) {
    let superAdminId: string | null = null
    try {
        const isCron = isValidCronRequest(req)

        const session = await getServerSession(authOptions)
        const isSuperAdmin = session?.user?.role === 'SUPER_ADMIN'
        if (isSuperAdmin) superAdminId = session!.user.id

        if (!isCron && !isSuperAdmin) {
            return ApiResponse.unauthorized("Unauthorized")
        }

        const { swept: [logs, notifications, challenges, counts, tabs, contacts, refusedScans], punches } = await JobHeartbeatService.run("prune", async () => {
            const swept = await Promise.all([
                MaintenanceService.pruneOldLogs(),
                MaintenanceService.pruneOldNotifications(),
                // The check-in app's one-time numbers, a day after they ran out (ATTENDANCE_PLAN.md §9.2).
                AttendanceChallengeService.prune(),
                // Sign-in counts whose fifteen minutes have passed: every email
                // typed has one (lib/sign-in-lock.ts).
                sweepExpiredCounts(),
                // Open tabs that left unheard, past the window (lib/presence.ts).
                UserService.pruneOpenTabs(),
                // A terminal's first contacts, 7 days after each came (ATTENDANCE_PLAN.md §17.8).
                TerminalFirstContactService.prune(),
                // Scans refused from an office's agent, 60 days after each last came (§17.15).
                RefusedScanService.prune(),
                sweepClientPortalPreviews(),
                // Who was sent which company report, after 90 days (LATER_CHANGES_PLAN.md §7.73).
                CompanyReportService.prune(),
            ])
            // Raw punches past their own year and the next, on locked days (ATTENDANCE_PLAN.md §15). Last,
            // so that one failing leaves the rest done.
            return { swept, punches: await AttendancePunchRetentionService.prune() }
        })

        return ApiResponse.success({ logs, notifications, challenges: challenges.count, counts, tabs, contacts, refusedScans, punches })
    } catch (error: any) {
        if (isNextInternalError(error)) throw error
        console.error('Prune cron failed:', error)
        const ref = await AuditLogService.logSystemError({ error, route: '/api/cron/prune', method: 'GET', superAdminId })
        return ApiResponse.error(AuditLogService.friendlyErrorMessage(ref), 500)
    }
}
