import { NextResponse } from "next/server"
import * as Sentry from "@sentry/nextjs"
import { APP_ICON_SHAPES, isAppIconShape, readAppIcon } from "@/lib/app-icon"
import { drawAppIcon } from "@/lib/app-icon-draw"

/**
 * A company's icon for what's installed from the browser, at a signed address
 * that opens with no session (lib/app-icon.ts says why). One that can't be
 * drawn is Nizmo's, never a blank.
 */
export async function GET(_req: Request, context: { params: Promise<{ shape: string; drawing: string }> }) {
    const { shape, drawing } = await context.params
    const icon = readAppIcon(drawing)
    if (!icon || !isAppIconShape(shape)) return new NextResponse(null, { status: 404 })
    const png = await drawAppIcon(icon, shape).catch(error => {
        Sentry.captureException(error)
        return null
    })
    if (!png) return new NextResponse(null, { status: 307, headers: { Location: APP_ICON_SHAPES[shape].nizmo, "Cache-Control": "private, no-store" } })
    return new NextResponse(new Uint8Array(png), {
        headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
    })
}
