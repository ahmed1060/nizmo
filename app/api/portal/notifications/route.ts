import { ApiResponse } from "@/lib/api-response"
import { withStandardHandler } from "@/lib/api-utils"
import { clientNotifications, previewClientNotifications, readClientNotifications } from "@/lib/services/client-notifications.service"

export const GET = withStandardHandler(async (_req, { user, portalPreview }) =>
    ApiResponse.success(portalPreview ? await previewClientNotifications(portalPreview) : await clientNotifications(user)),
{ clientArea: true, portalPreviewRead: true })

export const PATCH = withStandardHandler(async (_req, { user }) => {
    await readClientNotifications(user)
    return ApiResponse.success(null)
}, { clientArea: true })
