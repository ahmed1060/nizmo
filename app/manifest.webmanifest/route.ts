import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { appIconOf } from "@/lib/app-icon"
import { NIZMO_MANIFEST, companyManifest } from "@/lib/app-manifest"
import { authOptions } from "@/lib/auth"
import { companyNameIn } from "@/lib/company-name"
import { keepsNizmoName } from "@/lib/company-scope"
import { requestLocale } from "@/lib/locale"
import { defaultBrandColour, ownColour } from "@/lib/page-brand-colour"
import { prisma } from "@/lib/prisma"
import { logoPathOf } from "@/lib/stored-files"

/**
 * What the site is installed as (THIRD_CHANGES_PLAN.md §1.4), for whoever is
 * signed in: their company's name and icon, for its people and its clients,
 * and Nizmo's for the Super Admin, previewing a role too. Nothing for anyone
 * else, and no page before sign-in links it (components/ManifestLink.tsx), so
 * a browser offers to install only once it can carry the company's.
 */
export async function GET(req: Request) {
    const user = (await getServerSession(authOptions))?.user
    if (!user?.id) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } })
    return NextResponse.json(await manifestFor(user, req), {
        headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store" },
    })
}

async function manifestFor(user: { role: string; companyId?: string | null; preview?: unknown }, req: Request) {
    const company = !keepsNizmoName(user) && user.companyId
        ? await prisma.company.findUnique({ where: { id: user.companyId }, select: { name: true, nameAr: true, logoUrl: true, brandColour: true } })
        : null
    if (!company) return NIZMO_MANIFEST
    const name = companyNameIn(requestLocale(req), company)
    const brand = ownColour(user, company.brandColour) ?? await defaultBrandColour()
    return companyManifest(name, appIconOf({ name, logoPath: logoPathOf(company.logoUrl), brand }))
}
