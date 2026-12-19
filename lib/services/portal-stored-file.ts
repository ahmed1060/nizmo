import { NextResponse } from "next/server"
import { ownFilePath } from "@/lib/record-files"
import { supabase } from "@/lib/storage"

const INLINE_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"])

/** Sends a file whose visibility the route has already checked, through this origin. */
export async function portalStoredFile(url: string | undefined, companyId: string, folder: string, filename?: string) {
    const path = url && ownFilePath(url, companyId, folder)
    if (!path || !supabase) return new NextResponse(null, { status: 404 })
    const { data, error } = await supabase.storage.from("app-assets").download(path)
    if (error || !data) return new NextResponse(null, { status: 404 })
    const inline = INLINE_FILE_TYPES.has(data.type)
    const disposition = inline ? "inline" : "attachment"
    const name = filename && encodeURIComponent(filename.toWellFormed()).replace(/['()*]/g, ch => `%${ch.charCodeAt(0).toString(16)}`)
    // The bucket is shared with existing uploads. Only send an expected MIME
    // inline, and keep other file types out of the portal page's origin.
    return new NextResponse(data, {
        headers: {
            "Content-Type": inline ? data.type : "application/octet-stream",
            "Content-Disposition": name ? `${disposition}; filename*=UTF-8''${name}` : disposition,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
        },
    })
}
