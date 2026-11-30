import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { currentRelease, whatsNewShown } from "@/lib/services/release.service"

/**
 * The version label's release (LATER_CHANGES_PLAN.md §7.27): which release of
 * Nizmo is running, the day it was built and its short code. Open to anyone,
 * signed in or not, as the sign-in page shows it too: it says nothing about
 * any company or person. `data` is null where it can't be read.
 */
export const dynamic = "force-dynamic"

export async function GET() {
    const data = await currentRelease({
        VERCEL_ENV: process.env.VERCEL_ENV,
        VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
        NIZMO_BUILT_AT: process.env.NIZMO_BUILT_AT,
    }, prisma).catch(() => null)
    // Whether the dialog shows What's new: System settings can switch it off for all of Nizmo.
    const whatsNew = await whatsNewShown(prisma).catch(() => true)
    return NextResponse.json({ data, whatsNew }, { headers: { "Cache-Control": "no-store" } })
}
