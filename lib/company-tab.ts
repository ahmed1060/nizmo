import type { Metadata } from "next"
import { cookies, headers } from "next/headers"
import { appIconOf } from "@/lib/app-icon"
import { companyNameIn } from "@/lib/company-name"
import { resolveLocale } from "@/lib/locale"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { fileHref, logoPathOf } from "@/lib/stored-files"
import { companyIcons } from "@/lib/tab-icon"

/**
 * A signed-in person's browser tab (THIRD_CHANGES_PLAN.md §1.3): their
 * company's name, in the page's language, and its icon. A layout or a page
 * sends it as its metadata, so the tab never opens as Nizmo's first; the name
 * of the page goes before the company's in the browser (lib/useTabTitle.ts),
 * as a layout can't tell which page it's around. With no company, nothing:
 * the root layout's, which are Nizmo's.
 *
 * An iPhone takes the name and the icon of a site added to its home screen
 * from here too (§1.4). `logoPath` is the logo's in the storage, where
 * `logoUrl` is the client's area's own address for it.
 */
export async function companyTab(company: { name: string; nameAr?: string | null; logoUrl: string | null } | null, brand: string | null, logoPath = logoPathOf(company?.logoUrl)): Promise<Metadata> {
    if (!company?.name) return {}
    const locale = resolveLocale((await cookies()).get("NEXT_LOCALE")?.value, (await headers()).get("accept-language"))
    const name = companyNameIn(locale, company)
    const colour = brand ?? await defaultBrandColour()
    return {
        title: name,
        icons: companyIcons({ name, logoHref: fileHref(company.logoUrl) ?? null, brand: colour, app: appIconOf({ name, logoPath, brand: colour }) }),
        appleWebApp: { title: name },
    }
}
