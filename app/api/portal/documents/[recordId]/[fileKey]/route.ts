import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { portalDocumentFile } from "@/lib/services/portal-documents.service"
import { portalStoredFile } from "@/lib/services/portal-stored-file"
import { RECORD_FILES_FOLDER } from "@/lib/record-files"

export const GET = withStandardHandler(async (_req, { user }, _body, context) => {
    const { recordId, fileKey } = await context.params as { recordId: string; fileKey: string }
    const file = await portalDocumentFile(user, recordId, fileKey)
    if (!file || !user.companyId) return new NextResponse(null, { status: 404 })
    return portalStoredFile(file.url, user.companyId, RECORD_FILES_FOLDER, file.name)
}, { clientArea: true })
