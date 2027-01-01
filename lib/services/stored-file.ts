import { NextResponse } from "next/server"
import { supabase } from "@/lib/storage"
import { FILE_SIZE_HEADER } from "@/lib/stored-files"
import { logoOnPlate } from "@/lib/tab-icon"

const INLINE_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"])

/** By this person's browser alone, for a day. */
const KEPT = "private, max-age=86400"

/**
 * Sends a stored file through Nizmo's own address, once the route has checked
 * who's asking: the portal's (portal-stored-file.ts) and the company's
 * people's (app/api/files). Photos and PDFs open in the browser; any other
 * type is a download, so nothing uploaded runs as a page of Nizmo's.
 */
export async function sendStoredFile(path: string, filename?: string, { keep = false, tabIcon = false }: {
    /** Kept by this person's browser for a day: a logo or a person's photo, on every page, whose name changes when it does. */
    keep?: boolean
    /** A logo as the browser's tab draws it, on its plate (lib/tab-icon.ts). */
    tabIcon?: boolean
} = {}): Promise<NextResponse> {
    if (!supabase) return new NextResponse(null, { status: 404 })
    const { data, error } = await supabase.storage.from("app-assets").download(path)
    if (error || !data) return new NextResponse(null, { status: 404 })
    if (tabIcon) {
        const icon = logoOnPlate(Buffer.from(await data.arrayBuffer()))
        if (!icon) return new NextResponse(null, { status: 404 })
        return new NextResponse(icon, {
            headers: {
                "Content-Type": "image/svg+xml",
                "Cache-Control": KEPT,
                "X-Content-Type-Options": "nosniff",
                // Drawn here, with only the picture in it. Opened by itself, it still runs nothing.
                "Content-Security-Policy": "default-src 'none'; img-src data:; sandbox",
            },
        })
    }
    const inline = INLINE_FILE_TYPES.has(data.type)
    const disposition = inline ? "inline" : "attachment"
    const name = filename && encodeURIComponent(filename.toWellFormed()).replace(/['()*]/g, ch => `%${ch.charCodeAt(0).toString(16)}`)
    return new NextResponse(data, {
        headers: {
            // The bucket is shared with existing uploads. Only send an expected
            // MIME inline, and keep other file types out of the page's origin.
            "Content-Type": inline ? data.type : "application/octet-stream",
            "Content-Disposition": name ? `${disposition}; filename*=UTF-8''${name}` : disposition,
            "Cache-Control": keep ? KEPT : "private, no-store",
            [FILE_SIZE_HEADER]: String(data.size),
            "X-Content-Type-Options": "nosniff",
            // Chrome's PDF viewer refuses a sandboxed PDF, which runs nothing in the page's origin anyway.
            ...(data.type === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
        },
    })
}
