'use client'

import { usePathname } from 'next/navigation'
import { TabLinks } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { PORTAL_TAX_NOTICES } from '@/lib/tax-notices'

/** The portal's pages. From the Tax Authority is one only once the client has had something from it shown to them. */
export function PortalTabs({ fromAuthority }: { fromAuthority: boolean }) {
    const { t } = useLanguage()
    const pathname = usePathname()
    return (
        <div className="ui-portal-page ui-portal-tabs ui-doc-screen-only">
            <TabLinks label={t('portal_navigation')} items={[
                { href: '/portal', label: t('tax_position'), current: pathname === '/portal' || pathname === '/portal/statement' },
                ...(fromAuthority ? [{ href: PORTAL_TAX_NOTICES, label: t('tax_from_authority'), current: pathname === PORTAL_TAX_NOTICES }] : []),
                { href: '/portal/documents', label: t('portal_documents'), current: pathname === '/portal/documents' },
                { href: '/portal/statements', label: t('portal_statements'), current: pathname.startsWith('/portal/statements') },
            ]} />
        </div>
    )
}
