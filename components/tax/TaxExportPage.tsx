'use client'

import { useLanguage } from '@/context/LanguageContext'
import AccessDenied from '@/components/AccessDenied'
import { HardDrivesIcon } from '@phosphor-icons/react/ssr'
import { EmptyState, Page, PageHeader } from '@/components/ui'
import TaxExportButton from './TaxExportButton'
import { useCan } from '@/lib/useCan'
import { useModules } from '@/lib/useModules'

/**
 * The tax portal's export button (CLIENT_PORTAL_PLAN.md §10; DESIGN.md §5.5,
 * The tax portal's export button; PR 319): where the button is taken from,
 * and how it's used, for whoever may update clients' tax position. Its
 * layout refuses a company whose package hasn't the client portal. Where the
 * office's tax server sends the figures (TAX_SERVER_PLAN.md), it says so in
 * the button's place: its file wouldn't be taken.
 */
export default function TaxExportPage({ fromServer }: { fromServer: boolean }) {
    const { t } = useLanguage()
    const { can } = useCan()
    const modules = useModules()

    // Decided on the first paint, from who the dashboard's layout read: the
    // page is the button itself, so nobody without the permission has it for
    // the moment the session takes to load.
    if (!can('tax.manage')) return <AccessDenied />

    return (
        <Page>
            <PageHeader
                title={t('tax_export_title')}
                subtitle={t('tax_export_subtitle').replace('{upload}', t('tax_upload'))}
                back={{ href: '/dashboard/clients', label: modules.label('clients') }}
            />
            {fromServer
                ? <div className="ui-panel"><EmptyState icon={HardDrivesIcon} title={t('tax_export_from_server')} detail={t('tax_export_from_server_detail')} /></div>
                : <TaxExportButton />}
        </Page>
    )
}
