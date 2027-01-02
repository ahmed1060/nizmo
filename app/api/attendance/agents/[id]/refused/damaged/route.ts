import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { AttendanceAgentService } from "@/lib/services/attendance-agent.service"
import { RefusedScanService } from "@/lib/services/refused-scan.service"
import { denyTerminals } from "@/lib/attendance/terminals-access"
import { DAMAGED_FILE_TYPE, damagedFile } from "@/lib/refused-scans-file"

/** The damaged records an agent sent, as an Excel sheet (ATTENDANCE_PLAN.md §17.15), for the same people as the list they're one line of: ?locale=en|ar. */
export const GET = withStandardHandler(async (req, session, _json, { params }) => {
    const agent = await AttendanceAgentService.agentOf(params.id)
    if (!agent) return ApiResponse.notFound("Agent not found")
    const denied = await denyTerminals(session, agent.companyId)
    if (denied) return denied
    // Anything but Arabic is English, so the file's name is never built from the address.
    const locale = new URL(req.url).searchParams.get("locale") === "ar" ? "ar" : "en"
    return new NextResponse(new Uint8Array(await damagedFile({ locale, ...(await RefusedScanService.damaged(agent)) })), {
        status: 200,
        headers: {
            "Content-Type": DAMAGED_FILE_TYPE,
            "Content-Disposition": `attachment; filename="damaged-scans-${locale}.xlsx"`,
            "Cache-Control": "private, no-store",
        },
    })
})
