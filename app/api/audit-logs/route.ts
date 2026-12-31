export const dynamic = 'force-dynamic'

import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { requestLocale } from "@/lib/locale"
import { parsePaging } from "@/lib/pagination"
import { CompanyAuditService } from "@/lib/services/company-audit.service"

/** The reader's own company's audit log (lib/company-audit.ts). Whose it is comes from who's signed in, never from what's asked. */
export const GET = withStandardHandler(async (req, session) => {
    const actor = session.user
    // The Super Admin is no company's, and reads every one's at /api/admin/audit-logs.
    if (!actor.companyId) return ApiResponse.forbidden()

    const { searchParams } = new URL(req.url)
    const asked = (key: string) => searchParams.get(key)?.trim().slice(0, 100) || undefined
    return ApiResponse.success(await CompanyAuditService.list({ ...actor, companyId: actor.companyId }, {
        search: asked('search'),
        entityType: asked('entityType'),
        action: asked('action'),
        doneBy: asked('doneBy'),
        startDate: asked('startDate'),
        endDate: asked('endDate'),
    }, parsePaging(searchParams, 20), requestLocale(req)))
}, { permission: "audit.view" })
