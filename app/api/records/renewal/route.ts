import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { completeRenewalSchema } from "@/lib/validations/record.schema"
import { RecordService } from "@/lib/services/record.service"

/**
 * Completing a record's renewal once its document is issued, after its task
 * was closed without it (LATER_CHANGES_PLAN.md §7.62): its new expiry date and
 * file, both needed.
 */
export const POST = withStandardHandler(async (_req, session, json) => {
    const validation = completeRenewalSchema.safeParse(json)
    if (!validation.success) return ApiResponse.badRequest("Validation Error", validation.error.format())
    return ApiResponse.success(await RecordService.completeRenewal(session, validation.data))
}, { permission: "records.contribute" })
