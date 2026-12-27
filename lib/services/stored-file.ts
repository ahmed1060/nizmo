import { NextResponse } from "next/server"
import { supabase } from "@/lib/storage"

const INLINE_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"])

/**
 * Sends a stored file through Nizmo's own address, once the route has checked
 * who's asking: the portal's (portal-stored-file.ts) and the company's
 * people's (app/api/files). Photos and PDFs open in the browser; any other
 * type is a download, so nothing uploaded runs as a page of Nizmo's.
 */
export async function sendStoredFile(path: string, filename?: string, { keep = false }: {
    /** Kept by this person's browser for a day: a logo or a person's photo, on every page, whose name changes when it does. */
    keep?: boolean
} = {}): Promise<NextResponse> {
    if (!supabase) return new NextResponse(null, { status: 404 })
    const { data, error } = await supabase.storage.from("app-assets").download(path)
    if (error || !data) return new NextResponse(null, { status: 404 })
    const inline = INLINE_FILE_TYPES.has(data.type)
    const disposition = inline ? "inline" : "attachment"
    const name = filename && encodeURIComponent(filename.toWellFormed()).replace(/['()*]/g, ch => `%${ch.charCodeAt(0).toString(16)}`)
    return new NextResponse(data, {
        headers: {
            // The bucket is shared with existing uploads. Only send an expected
            // MIME inline, and keep other file types out of the page's origin.
            "Content-Type": inline ? data.type : "application/octet-stream",
            "Content-Disposition": name ? `${disposition}; filename*=UTF-8''${name}` : disposition,
            "Cache-Control": keep ? "private, max-age=86400" : "private, no-store",
            "X-Content-Type-Options": "nosniff",
            // Chrome's PDF viewer refuses a sandboxed PDF, which runs nothing in the page's origin anyway.
            ...(data.type === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
        },
    })
}
