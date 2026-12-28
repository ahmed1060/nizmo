"use client"

import { usePathname } from "next/navigation"
import { useLanguage } from "@/context/LanguageContext"
import { resolveTitleKey, buildTitle, ownsItsTitle } from "@/lib/page-title"
import { moduleForTitleKey } from "@/lib/modules"
import { useModules } from "@/lib/useModules"
import { useTabTitle } from "@/lib/useTabTitle"

/**
 * Sets the browser tab title per route: "Obligations — Nile Works", the page
 * and then the person's company, rather than the company's name alone on all
 * thirty-five dashboard pages. Renders nothing.
 *
 * Why a client component rather than a `metadata` export per page: twenty-seven
 * of the dashboard's pages are Client Components, and a Client Component cannot
 * export metadata at all. The alternative is a layout.tsx beside each one —
 * twenty-seven new files whose titles would then be frozen in English, because
 * `metadata` is static while this app's locale is a runtime cookie. One mount
 * point that reads the live locale gets both, and a page behind a login has no
 * SEO to lose by having its title set client-side. The company's name and icon
 * are there from the start, sent by the dashboard layout (lib/company-tab.ts).
 */
export default function PageTitle({ company }: {
    /** Its name in the page's language; null for the Super Admin, whose tab stays Nizmo's with a company in view too. */
    company: string | null
}) {
    const pathname = usePathname() || ""
    const { t } = useLanguage()
    const modules = useModules()

    // A module's tab title should say what its sidebar entry says. Routes
    // that are not modules — Audit Logs, Requests History — keep their
    // translated name, which is what moduleForTitleKey returning null means.
    const key = resolveTitleKey(pathname)
    const mod = moduleForTitleKey(key)
    const section = mod ? modules.label(mod) : key && t(key)

    useTabTitle(ownsItsTitle(pathname) ? null : buildTitle(section, company))
    return null
}
