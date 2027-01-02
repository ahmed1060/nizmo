import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { AttendanceAgentService } from "@/lib/services/attendance-agent.service"
import { RefusedScanService } from "@/lib/services/refused-scan.service"
import { denyTerminals } from "@/lib/attendance/terminals-access"

/** The scans refused from an agent, each with why (ATTENDANCE_PLAN.md §17.15), for whoever reaches the company's terminals. */
export const GET = withStandardHandler(async (_req, session, _json, { params }) => {
    const agent = await AttendanceAgentService.agentOf(params.id)
    if (!agent) return ApiResponse.notFound("Agent not found")
    const denied = await denyTerminals(session, agent.companyId)
    if (denied) return denied
    return ApiResponse.success(await RefusedScanService.list(agent))
})
