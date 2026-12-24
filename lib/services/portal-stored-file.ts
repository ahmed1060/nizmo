import { NextResponse } from "next/server"
import { ownFilePath } from "@/lib/record-files"
import { sendStoredFile } from "@/lib/services/stored-file"

/** Sends a file whose visibility the route has already checked, through this origin. */
export async function portalStoredFile(url: string | undefined, companyId: string, folder: string, filename?: string) {
    const path = url && ownFilePath(url, companyId, folder)
    if (!path) return new NextResponse(null, { status: 404 })
    return sendStoredFile(path, filename)
}
