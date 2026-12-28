import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { fileFor } from "@/lib/services/file-access.service"
import { sendStoredFile } from "@/lib/services/stored-file"
import { TAB_ICON_QUERY } from "@/lib/tab-icon"

/**
 * Every uploaded file the company's people open (LATER_CHANGES_PLAN.md
 * §7.77): checked against what carries it, each time, then sent from here.
 * Not theirs, or nothing's, is the same 404.
 */
export const GET = withStandardHandler(async (req, session, _body, context) => {
    const { path } = await context.params as { path: string[] }
    const file = await fileFor(session, path)
    if (!file) return new NextResponse(null, { status: 404 })
    return sendStoredFile(file.path, file.name, { keep: file.keep, tabIcon: path[1] === "logos" && new URL(req.url).searchParams.has(TAB_ICON_QUERY) })
    // The step that asks for a mobile number shows the company's logo.
}, { allowEmployeeMobileSetup: true })
