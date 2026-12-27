import { NextResponse } from "next/server"
import { withStandardHandler } from "@/lib/api-utils"
import { sendStoredFile } from "@/lib/services/stored-file"
import { mayShrink } from "@/lib/stored-file-sizes"
import { storedPath } from "@/lib/stored-files"

/** One of the files the list named, for the Super Admin's browser to make smaller (LATER_CHANGES_PLAN.md §7.77, PR 5). */
export const GET = withStandardHandler(async (_req, session, _body, context) => {
    const { path } = await context.params as { path: string[] }
    const stored = storedPath(path)
    if (session.user.role !== "SUPER_ADMIN" || !stored || !mayShrink({ path: stored.path, size: Infinity })) return new NextResponse(null, { status: 404 })
    return sendStoredFile(stored.path)
})
