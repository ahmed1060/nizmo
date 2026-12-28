'use client'

import { usePathname } from 'next/navigation'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn, type CompanyNames } from '@/lib/company-name'
import { buildTitle, ownsItsTitle, resolveTitleKey } from '@/lib/page-title'
import { useTabTitle } from '@/lib/useTabTitle'

/**
 * The browser tab in the client's area: the page, then the office's name, as
 * the company's people have theirs (components/PageTitle.tsx). Draws nothing.
 */
export function PortalTitle({ company }: { company: CompanyNames | null }) {
    const pathname = usePathname() || ''
    const { t, locale } = useLanguage()
    const key = resolveTitleKey(pathname)
    useTabTitle(ownsItsTitle(pathname) ? null : buildTitle(key && t(key), company && companyNameIn(locale, company)))
    return null
}
