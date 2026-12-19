import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { setDocumentSectionVisibility } from "@/lib/services/portal-documents.service"

export const PATCH = withStandardHandler(async (_req, { user }, body) => {
    if (typeof body?.id !== "string" || !body.id || typeof body.shared !== "boolean") {
        return ApiResponse.badRequest("Invalid section visibility")
    }
    return ApiResponse.success(await setDocumentSectionVisibility(user, body.id, body.shared))
}, { permission: "records.share" })
