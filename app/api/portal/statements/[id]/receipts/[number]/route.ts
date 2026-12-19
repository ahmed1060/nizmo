import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { portalStatementReceipt } from "@/lib/services/issued-statement.service"
import { portalStoredFile } from "@/lib/services/portal-stored-file"
import { RECEIPTS_FOLDER } from "@/lib/task-costs"

export const GET = withStandardHandler(async (_req, { user, portalPreview }, _body, context) => {
    const viewer = portalPreview ?? user
    if (!viewer.companyId || !viewer.clientId) return new NextResponse(null, { status: 404 })
    const { id, number: segment } = await context.params as { id: string; number: string }
    const number = Number(segment)
    if (!id || !Number.isSafeInteger(number) || number < 1) return new NextResponse(null, { status: 404 })
    const receipt = await portalStatementReceipt(viewer, id, number)
    return portalStoredFile(receipt?.url, viewer.companyId, RECEIPTS_FOLDER)
}, { clientArea: true, portalPreviewRead: true })
