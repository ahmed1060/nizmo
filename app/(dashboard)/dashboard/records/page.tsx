'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { recordsFilter } from '@/lib/record-expiry'
import { useSession } from 'next-auth/react'
import { PlusIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import AccessDenied from '@/components/AccessDenied'
import { Button, Page, PageHeader } from '@/components/ui'
import RecordsList from '@/components/records/RecordsList'
import { useModules } from '@/lib/useModules'
import { useCan } from '@/lib/useCan'

/**
 * Every record across the company's clients (CLIENTS_PLAN.md §0.2), with
 * search and a filter by expiry or for archived clients'. Add record here asks which client
 * it's for in the same form, and the record is added without leaving.
 */
export default function RecordsPage() {
    const params = useSearchParams()
    const expiry = params?.get('expiry') ?? null
    const { t } = useLanguage()
    const modules = useModules()
    const { data: session } = useSession()
    const { can } = useCan()
    const [adding, setAdding] = useState(false)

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
            <RecordsList linkedCompanyId={recordsFilter(expiry) ? params?.get('companyId') : undefined}
                adding={adding && can('records.contribute')} onAddingChange={setAdding} />
        </Page>
    )
}
