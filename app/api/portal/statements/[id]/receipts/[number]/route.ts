import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { portalStatementReceipt } from "@/lib/services/issued-statement.service"
import { portalStoredFile } from "@/lib/services/portal-stored-file"
import { RECEIPTS_FOLDER } from "@/lib/task-costs"

export const GET = withStandardHandler(async (_req, { user }, _body, context) => {
    if (!user.companyId || !user.clientId) return new NextResponse(null, { status: 404 })
    const { id, number: segment } = await context.params as { id: string; number: string }
    const number = Number(segment)
    if (!id || !Number.isSafeInteger(number) || number < 1) return new NextResponse(null, { status: 404 })
    const receipt = await portalStatementReceipt({ id: user.id, companyId: user.companyId, clientId: user.clientId }, id, number)
    return portalStoredFile(receipt?.url, user.companyId, RECEIPTS_FOLDER)
}, { clientArea: true })
