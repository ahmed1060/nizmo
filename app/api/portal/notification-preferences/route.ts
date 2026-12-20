import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { setClientEmailPreference } from "@/lib/services/client-notifications.service"

export const PUT = withStandardHandler(async (_req, { user }, body) => {
    if (typeof body?.on !== "boolean") return ApiResponse.badRequest("Invalid email preference")
    return ApiResponse.success({ on: await setClientEmailPreference(user, body.on) })
}, { clientArea: true })
