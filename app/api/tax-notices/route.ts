import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { parsePaging } from "@/lib/pagination"
import { taxNoticesOf } from "@/lib/services/tax-notice.service"
import { noticeKind, NOTICES_PAGE } from "@/lib/tax-notices"

/**
 * What the Tax Authority sent a client (TAX_SERVER_PLAN.md): a page of its
 * letters, alerts and bell notifications, or of one kind. For whoever may see
 * tax positions, as the client's Tax position is.
 */
export const GET = withStandardHandler(async (req, session) => {
    const searchParams = new URL(req.url).searchParams
    return ApiResponse.success(await taxNoticesOf(session.user as any, searchParams.get("clientId"), noticeKind(searchParams.get("kind")), parsePaging(searchParams, NOTICES_PAGE, 20)))
}, { permission: "tax.view" })
