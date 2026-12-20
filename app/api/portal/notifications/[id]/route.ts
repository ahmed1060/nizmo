import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { readClientNotifications } from "@/lib/services/client-notifications.service"

export const PATCH = withStandardHandler(async (_req, { user }, _body, context) => {
    const { id } = await context.params
    if (typeof id !== "string" || !id) return ApiResponse.notFound()
    await readClientNotifications(user, id)
    return ApiResponse.success(null)
}, { clientArea: true })
