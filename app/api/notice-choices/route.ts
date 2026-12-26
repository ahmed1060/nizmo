import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { NoticeDeviceService } from "@/lib/services/notice-device.service"
import { deviceChoicesSchema } from "@/lib/validations/notice-device.schema"

/** What the signed-in person chose for all their devices: the kinds, and their quiet hours. */
export const PUT = withStandardHandler(async (_req, session, json) => {
    const choices = deviceChoicesSchema.safeParse(json)
    if (!choices.success) return ApiResponse.badRequest("Validation Error", choices.error.format())
    await NoticeDeviceService.choose(session.user, choices.data)
    return ApiResponse.success(choices.data)
})
