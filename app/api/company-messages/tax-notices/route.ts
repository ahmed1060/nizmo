import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { messagesCompanyId } from "@/lib/client-message-template"
import { setTaxNoticeSettings, taxNoticeSettings } from "@/lib/services/tax-notice-settings.service"

/**
 * What reaches clients from the Tax Authority by itself, on the Notifications
 * tab (TAX_SERVER_PLAN.md §5). Read by the company's Admins, and changed by
 * its owner, or by them while it has none; the Super Admin's for any company.
 */
const ADMINS = { allowedRoles: ["ADMIN", "SUPER_ADMIN"] }

export const GET = withStandardHandler(async (req, session) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    return ApiResponse.success(await taxNoticeSettings(session.user as any, companyId))
}, ADMINS)

const schema = z.object({ LETTERS: z.boolean(), ALERTS: z.boolean(), BELL: z.boolean() })

export const PUT = withStandardHandler(async (req, session, json) => {
    const companyId = messagesCompanyId(session.user as any, new URL(req.url).searchParams.get("companyId"))
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const validation = schema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success(await setTaxNoticeSettings(session.user as any, companyId, validation.data))
}, ADMINS)
