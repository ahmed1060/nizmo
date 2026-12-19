import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { clientNotifications, readClientNotifications } from "@/lib/services/client-notifications.service"

export const GET = withStandardHandler(async (_req, { user }) =>
    ApiResponse.success(await clientNotifications(user)),
{ clientArea: true })

export const PATCH = withStandardHandler(async (_req, { user }) => {
    await readClientNotifications(user)
    return ApiResponse.success(null)
}, { clientArea: true })
