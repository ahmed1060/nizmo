import type { Session } from "next-auth"
import { ApiResponse } from "@/lib/api-response"
import { CLIENT_AREA, isClientAccount, loggedAs } from "@/lib/client-session"
import { sessionCompanyName } from "@/lib/company-name"
import { deviceSession } from "@/lib/device-session"
import { requestLocale } from "@/lib/locale"
import { NoticeDeviceService } from "@/lib/services/notice-device.service"
import { ar } from "@/lib/translations/ar"
import { en } from "@/lib/translations/en"
import { seenDeviceSchema, turnOnDeviceSchema } from "@/lib/validations/notice-device.schema"

/**
 * The signed-in person's own devices for notifications, a phone or a computer
 * with the site closed (LATER_CHANGES_PLAN.md §7.76). The same for the
 * company's people at /api/notice-devices and for a client's people at
 * /api/portal/notice-devices, as each area's session reaches its own alone.
 */

/** A device turned on, and one sent to try, at most this often. */
export const TURN_ON_LIMIT = { maxRequests: 20, windowMs: 60_000, key: "notice-device-on" }
export const TEST_LIMIT = { maxRequests: 5, windowMs: 60_000, key: "notice-device-test" }

export const readDevices = async (_req: Request, session: Session) => ApiResponse.success(await NoticeDeviceService.settings(session.user))

export async function turnOnDevice(req: Request, session: Session, json: unknown) {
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
}

/** Nizmo opened in a browser that has it on. Null: it isn't on there for them. */
export async function deviceSeen(req: Request, session: Session, json: unknown) {
    const device = seenDeviceSchema.safeParse(json)
    if (!device.success) return ApiResponse.badRequest("Validation Error", device.error.format())
    const from = await deviceSession(req)
    return ApiResponse.success({ device: from && await NoticeDeviceService.seen(session.user, from, device.data.endpoint) })
}

type OfOne = { params: { id: string } | Promise<{ id: string }> }

/** Stops one of theirs. One already gone is gone. */
export async function removeDevice(_req: Request, session: Session, _json: unknown, { params }: OfOne) {
    const { id } = await params
    await NoticeDeviceService.remove(session.user, id)
    return ApiResponse.success({ id })
}

/** Sends one now, under the name theirs come under. */
export async function testDevice(req: Request, session: Session, _json: unknown, { params }: OfOne) {
    const { id } = await params
    const language = requestLocale(req) === "ar" ? "ar" : "en"
    const client = isClientAccount(session.user)
    // A Super Admin's session names Nizmo's own company, which is nobody's here.
    const company = loggedAs(session.user).superAdminId ? null : sessionCompanyName(language, session.user)
    const outcome = await NoticeDeviceService.test(session.user, id, {
        title: company ?? "Nizmo",
        body: (language === "ar" ? ar : en).device_notices_test_body,
        language,
        page: client ? `${CLIENT_AREA}/notification-preferences` : "/dashboard/notification-settings",
    })
    if (outcome === "NOT_FOUND" || outcome === "INVALID_TOKEN") return ApiResponse.notFound("Notifications are no longer on for this device.")
    return outcome === "SENT" ? ApiResponse.success({ sent: true }) : ApiResponse.error("The notification couldn't be sent. Try again.", 502)
}
