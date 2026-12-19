'use client'

import { usePathname } from 'next/navigation'
import { TabLinks } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'

export function PortalTabs() {
    const { t } = useLanguage()
    const pathname = usePathname()
    return (
        <div className="ui-portal-page ui-portal-tabs ui-doc-screen-only">
            <TabLinks label={t('portal_navigation')} items={[
                { href: '/portal', label: t('tax_position'), current: pathname === '/portal' || pathname === '/portal/statement' },
                { href: '/portal/documents', label: t('portal_documents'), current: pathname === '/portal/documents' },
                { href: '/portal/statements', label: t('portal_statements'), current: pathname.startsWith('/portal/statements') },
            ]} />
        </div>
    )
}
