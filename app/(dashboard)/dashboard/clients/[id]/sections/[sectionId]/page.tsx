'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { useParams } from 'next/navigation'
import { FolderIcon, HourglassIcon, PlusIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import AccessDenied from '@/components/AccessDenied'
import { Button, EmptyState, Page, PageHeader } from '@/components/ui'
import RecordsList from '@/components/records/RecordsList'
import { SectionKindBadge } from '@/components/records/SectionKind'
import type { SectionItem } from '@/components/records/types'
import { clientName, type ClientName } from '@/lib/client-list'
import { fetcher } from '@/lib/swr-fetcher'
import { useCan, useViewer } from '@/lib/useCan'

/**
 * One section of a client's records on a page of its own (CLIENTS_PLAN.md
 * §9.1): what it holds, and its records with search, a filter by expiry and
 * Add record, which starts in this section.
 */
export default function RecordSectionPage() {
    const { t, locale } = useLanguage()
    const { id, sectionId } = useParams<{ id: string; sectionId: string }>()
    // Who's looking, from the layout on the first paint, as on the client's page.
    const viewer = useViewer()
    const { can } = useCan()
    const seesRecords = can('records.view')
    const [adding, setAdding] = useState(false)
    const { data: body, error, mutate: reload } = useSWR<{ data: { client: ClientName & { archived?: boolean }; sections: SectionItem[] } }>(
        seesRecords ? `/api/records/sections?clientId=${encodeURIComponent(id)}` : null, fetcher,
    )

    if (viewer && !seesRecords) return <AccessDenied />

    const client = body?.data.client
    const section = body?.data.sections.find(s => s.id === sectionId)
    const back = { href: `/dashboard/clients/${encodeURIComponent(id)}`, label: client ? <bdi>{clientName(client, locale)}</bdi> : t('records_col_client') }

    if (!section) {
        // The section isn't among the client's, or the client isn't one they may see.
        const missing = !!body || (error as { status?: number } | undefined)?.status === 404
        return (
            <Page>
                <PageHeader title={t('records_section')} back={back} />
                <div className="ui-panel" role={missing || error ? undefined : 'status'}>
                    {missing
                        ? <EmptyState icon={FolderIcon} title={t('records_section_not_found')} />
                        : error
                            ? <EmptyState icon={WarningCircleIcon} title={t('records_load_failed')} action={<Button onClick={() => { void reload() }}>{t('try_again')}</Button>} />
                            : <EmptyState icon={HourglassIcon} title={t('loading')} />}
                </div>
            </Page>
        )
    }

    // Its client archived, it takes nothing new (CLIENTS_PLAN.md §4.3).
    const archived = !!client?.archived
    return (
        <Page>
            <PageHeader
                title={<span className="ui-title-with-badge"><bdi>{section.title}</bdi><SectionKindBadge kind={section.kind} /></span>}
                back={back}
                action={!archived && can('records.contribute') && <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('records_add')}</Button>}
            />
            <RecordsList
                clientId={id}
                section={section}
                sections={body!.data.sections}
                adding={!archived && adding && can('records.contribute')}
                onAddingChange={archived ? undefined : setAdding}
                onChanged={() => { void reload() }}
            />
        </Page>
    )
}
