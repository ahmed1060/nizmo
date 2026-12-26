import { z } from "zod"
import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { setNoticeVisible } from "@/lib/services/tax-notice.service"

/** Shows one line from the Tax Authority to its client's people, or hides it from them (TAX_SERVER_PLAN.md §5). */
const schema = z.object({ visible: z.boolean() })

export const PATCH = withStandardHandler(async (_req, session, json, { params }) => {
    const { id } = await params
    const validation = schema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success(await setNoticeVisible(session.user as any, id, validation.data.visible))
}, { permission: "tax.manage" })
