import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { requestLocale } from "@/lib/locale"
import { NoticeDeviceService } from "@/lib/services/notice-device.service"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"

/** Sends one now to one of the signed-in person's own devices. */
export const POST = withStandardHandler(async (req, session, _json, { params }) => {
    const language = requestLocale(req) === "ar" ? "ar" : "en"
    const outcome = await NoticeDeviceService.test(session.user, params.id, {
        title: "Nizmo", body: (language === "ar" ? ar : en).device_notices_test_body, language, page: "/dashboard/notification-settings",
    })
    if (outcome === "NOT_FOUND" || outcome === "INVALID_TOKEN") return ApiResponse.notFound("Notifications are no longer on for this device.")
    return outcome === "SENT" ? ApiResponse.success({ sent: true }) : ApiResponse.error("The notification couldn't be sent. Try again.", 502)
}, { rateLimit: { maxRequests: 5, windowMs: 60_000, key: "notice-device-test" } })
