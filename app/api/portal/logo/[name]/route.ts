import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { sendStoredFile } from "@/lib/services/stored-file"
import { storedPath } from "@/lib/stored-files"
import { TAB_ICON_QUERY } from "@/lib/tab-icon"

/** The client's own company's logo, now or as a sent statement kept it: only its folder's, never another company's. */
export const GET = withStandardHandler(async (req, { user, portalPreview }, _body, context) => {
    const viewer = portalPreview ?? user
    const { name } = await context.params as { name: string }
    const file = viewer.companyId ? storedPath([viewer.companyId, "logos", name]) : null
    if (!file) return new NextResponse(null, { status: 404 })
    return sendStoredFile(file.path, undefined, { keep: true, tabIcon: new URL(req.url).searchParams.has(TAB_ICON_QUERY) })
    // The page where a company asks its clients for two-factor shows the logo before they have it.
}, { clientArea: true, portalPreviewRead: true, allowClientMfaSetup: true })
