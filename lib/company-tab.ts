import type { Metadata } from "next"
import { cookies, headers } from "next/headers"
import { companyNameIn } from "@/lib/company-name"
import { resolveLocale } from "@/lib/locale"
import { defaultBrandColour } from "@/lib/page-brand-colour"
import { fileHref } from "@/lib/stored-files"
import { companyIcons } from "@/lib/tab-icon"

/**
 * A signed-in person's browser tab (THIRD_CHANGES_PLAN.md §1.3): their
 * company's name, in the page's language, and its icon. A layout or a page
 * sends it as its metadata, so the tab never opens as Nizmo's first; the name
 * of the page goes before the company's in the browser (lib/useTabTitle.ts),
 * as a layout can't tell which page it's around. With no company, nothing:
 * the root layout's, which are Nizmo's.
 */
export async function companyTab(company: { name: string; nameAr?: string | null; logoUrl: string | null } | null, brand: string | null): Promise<Metadata> {
    if (!company?.name) return {}
    const locale = resolveLocale((await cookies()).get("NEXT_LOCALE")?.value, (await headers()).get("accept-language"))
    const name = companyNameIn(locale, company)
    return { title: name, icons: companyIcons({ name, logoHref: fileHref(company.logoUrl) ?? null, brand: brand ?? await defaultBrandColour() }) }
}
