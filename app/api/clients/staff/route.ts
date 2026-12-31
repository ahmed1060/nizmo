import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { addClientStaff, clientTeam, removeClientStaff } from "@/lib/services/client-staff.service"

/**
 * Who's on a client (CLIENTS_PLAN.md §9.2). GET, `?clientId=`, for whoever
 * sees the client: its responsible accountant and the others who work on it.
 * POST adds some, `{ clientId, userIds }`, and DELETE takes one off,
 * `?clientId=&userId=`, for whoever may pick its accountant. Its refusals are
 * lib/api-errors.ts's.
 */
export const GET = withStandardHandler(async (req, session) => {
    return ApiResponse.success(await clientTeam(session.user as any, new URL(req.url).searchParams.get("clientId")))
}, { permission: "clients.view" })

export const POST = withStandardHandler(async (_req, session, body) => {
    return ApiResponse.success(await addClientStaff(session.user as any, body))
}, { permission: "clients.pick_accountant" })

export const DELETE = withStandardHandler(async (req, session) => {
    const params = new URL(req.url).searchParams
    return ApiResponse.success(await removeClientStaff(session.user as any, params.get("clientId"), params.get("userId")))
}, { permission: "clients.pick_accountant" })
