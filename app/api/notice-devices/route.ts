import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { deviceSession } from "@/lib/device-session"
import { NoticeDeviceService } from "@/lib/services/notice-device.service"
import { seenDeviceSchema, turnOnDeviceSchema } from "@/lib/validations/notice-device.schema"

/**
 * The signed-in person's own devices for notifications, a phone or a computer
 * with the site closed (LATER_CHANGES_PLAN.md §7.76): what their settings
 * page shows, turning one on, and saying it's still in use.
 */
export const GET = withStandardHandler(async (_req, session) => ApiResponse.success(await NoticeDeviceService.settings(session.user)))

export const POST = withStandardHandler(async (req, session, json) => {
    const device = turnOnDeviceSchema.safeParse(json)
    if (!device.success) return ApiResponse.badRequest("Validation Error", device.error.format())
    const from = await deviceSession(req)
    if (!from) return ApiResponse.unauthorized()
    try {
        const { endpoint, keys } = device.data
        return ApiResponse.success(await NoticeDeviceService.turnOn(session.user, from, { endpoint, ...keys }, req.headers.get("user-agent")))
    } catch (error) {
        if (error instanceof Error && error.message === "DEVICE_NOTICES_OFF") return ApiResponse.forbidden("Notifications on devices are off.")
        if (error instanceof Error && error.message === "DEVICE_NOT_SUPPORTED") return ApiResponse.badRequest("This browser's notifications aren't supported.")
        throw error
    }
}, { rateLimit: { maxRequests: 20, windowMs: 60_000, key: "notice-device-on" } })

/** Nizmo opened in a browser that has it on. Null: it isn't on there for them. */
export const PUT = withStandardHandler(async (req, session, json) => {
    const device = seenDeviceSchema.safeParse(json)
    if (!device.success) return ApiResponse.badRequest("Validation Error", device.error.format())
    const from = await deviceSession(req)
    return ApiResponse.success({ device: from && await NoticeDeviceService.seen(session.user, from, device.data.endpoint) })
})
