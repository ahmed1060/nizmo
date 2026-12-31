'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { useSearchParams } from 'next/navigation'
import { recordsFilter } from '@/lib/record-expiry'
import { useSession } from 'next-auth/react'
import { HourglassIcon, PlusIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import AccessDenied from '@/components/AccessDenied'
import { Button, EmptyState, Page, PageHeader } from '@/components/ui'
import RecordsList from '@/components/records/RecordsList'
import { useAddressState } from '@/components/filters/useAddressState'
import type { SectionItem } from '@/components/records/types'
import type { ClientName } from '@/lib/client-list'
import { useCompany } from '@/context/CompanyContext'
import { fetcher } from '@/lib/swr-fetcher'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useModules } from '@/lib/useModules'
import { useCan } from '@/lib/useCan'

/**
 * Every record across the company's clients (CLIENTS_PLAN.md §0.2), with
 * search and a filter by expiry or for archived clients'. Add record here asks which client
 * it's for in the same form, and the record is added without leaving. A
 * client's View all records opens it on that client's alone (§9.1), where
 * the record is added to that one.
 */
export default function RecordsPage() {
    const params = useSearchParams()
    const expiry = params?.get('expiry') ?? null
    const { t } = useLanguage()
    const modules = useModules()
    const { data: session } = useSession()
    const { can } = useCan()
    const [adding, setAdding] = useState(false)
    // The one client it's filtered to, with its name and sections.
    const [clientId, setClientId] = useAddressState<string>('clientId', '', raw => raw.length > 0)
    const { data: only, error: onlyError } = useSWR<{ data: { client: ClientName & { archived?: boolean }; sections: SectionItem[] } }>(
        clientId && can('records.view') ? `/api/records/sections?clientId=${encodeURIComponent(clientId)}` : null, fetcher,
    )

    // Another company picked by a Super Admin: that client isn't one of its own, as in the other lists' client filters.
    const { selectedCompanyId } = useCompany()
    useCompanyChange(selectedCompanyId, () => { setClientId(''); setAdding(false) })

    // Once the session is known: before it loads nobody holds anything.
    if (session?.user && !can('records.view')) return <AccessDenied />

    return (
        <Page>
            <PageHeader
                title={modules.label('records')}
                subtitle={t('records_subtitle')}
                action={can('records.contribute') && <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('records_add')}</Button>}
            />
            {/* The list reads its filter from the address, a reminder's link or its own; the link names its company too. */}
            {/* That client's sections first, as the section it was left on is one of them. */}
            {clientId && !only && !onlyError
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('records_loading')} /></div>
                : <RecordsList linkedCompanyId={recordsFilter(expiry) ? params?.get('companyId') : undefined}
                    only={clientId ? { id: clientId, name: only?.data.client, archived: only?.data.client.archived, clear: () => setClientId('') } : undefined}
                    sections={clientId ? only?.data.sections : undefined}
                    adding={adding && can('records.contribute')} onAddingChange={setAdding} />}
        </Page>
    )
}
