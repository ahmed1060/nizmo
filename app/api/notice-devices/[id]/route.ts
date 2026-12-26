import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { NoticeDeviceService } from "@/lib/services/notice-device.service"

/** Stops one of the signed-in person's own devices. One already gone is gone. */
export const DELETE = withStandardHandler(async (_req, session, _json, { params }) => {
    await NoticeDeviceService.remove(session.user, params.id)
    return ApiResponse.success({ id: params.id })
})
