'use client'

import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { useParams, useSearchParams } from 'next/navigation'
import { ArrowCounterClockwiseIcon, HourglassIcon, MapPinPlusIcon, PlusIcon, StorefrontIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import AccessDenied from '@/components/AccessDenied'
import { Button, Card, Details, EmptyState, Page, PageHeader, Section, SectionLink, StatusBadge } from '@/components/ui'
import LocationsList from '@/components/locations/LocationsList'
import ChargesList from '@/components/charges/ChargesList'
import TaxPosition from '@/components/tax/TaxPosition'
import { AccountantCard } from '@/components/tax/ResponsibleAccountant'
import { OpenClientPortalPreview } from '@/components/portal/OpenClientPortalPreview'
import ClientPeople from '@/components/client-accounts/ClientPeople'
import RecordsList from '@/components/records/RecordsList'
import SectionsCard from '@/components/records/SectionsCard'
import type { SectionItem } from '@/components/records/types'
import { googleMapsLink } from '@/lib/attendance/geo'
import { fetcher } from '@/lib/swr-fetcher'
import { useModules } from '@/lib/useModules'
import { useCan, useViewer } from '@/lib/useCan'
import { editsProfile } from '@/lib/profile-access'
import { useFeatures } from '@/lib/features/useFeatures'
import { clientName, ownerName, type ClientName } from '@/lib/client-list'

type Client = {
    id: string
    name: string
    nameAr?: string | null
    ownerName: string
    ownerNameAr?: string | null
    mobileNumber: string
    /** Its number on the tax portal, where it's known. */
    taxNumber?: string | null
    locationName: string
    locationLink: string | null
    /** Its HQ, if it has one yet. */
    locations: { id: string; name: string; latitude: number | null; longitude: number | null }[]
    /** Archived, as it had tasks or records when it was deleted (CLIENTS_PLAN.md §4.3). */
    archivedAt?: string | null
    previewAvailable?: boolean
}

/**
 * A client's own page (CLIENTS_PLAN.md §0.2, §2.4): its details, for
 * whoever may see clients, its locations, for whoever may see locations, its
 * charges, for whoever may see charges (§6.4), and its records, for whoever
 * may see records. Someone who may see only records, as an ordinary employee
 * may, still gets the client's name and its records; someone who may see
 * only charges, its name and its charges, to mark them collected.
 */
export default function ClientPage() {
    const { t, locale } = useLanguage()
    const modules = useModules()
    const { id } = useParams<{ id: string }>()
    const params = useSearchParams()
    const openRecordId = params.get('record')
    // Who's looking, from the layout on the first paint: the session hook comes a moment later.
    const viewer = useViewer()
    const { can } = useCan()
    const seesClient = can('clients.view')
    const seesRecords = can('records.view')
    const seesLocations = can('locations.view')
    const seesCharges = can('charges.view')
    // Its obligations, on the Obligations list filtered to it: whoever sees only their own
    // has a list the client doesn't narrow (LATER_CHANGES_PLAN.md §7.7, 7b).
    const seesObligations = can('obligations.view')
    // Its tax position, where the company's package has the client portal (CLIENT_PORTAL_PLAN.md §3.5).
    const features = useFeatures()
    const seesTax = features.has('TAX_POSITION') && can('tax.view')
    // Its people who sign in to the client portal, for whoever may manage them (PR 326).
    const canPreview = can('client_portal.preview')
    const seesPeople = features.has('TAX_POSITION') && can('client_accounts.view')
    const [adding, setAdding] = useState(false)
    const [addingLocation, setAddingLocation] = useState(false)
    const [restoring, setRestoring] = useState(false)
    const { showToast } = useToast()
    const { mutate } = useSWRConfig()

    const { data: clientBody, error: clientError, isLoading: clientLoading, mutate: reloadClient } = useSWR<{ data: Client }>(seesClient ? `/api/clients?id=${encodeURIComponent(id)}` : null, fetcher)
    const { data: sectionsBody, error: sectionsError, isLoading: sectionsLoading, mutate: reloadSections } = useSWR<{ data: { client: ClientName & { id: string; archived?: boolean }; sharingEnabled?: boolean; sections: SectionItem[] } }>(
        seesRecords ? `/api/records/sections?clientId=${encodeURIComponent(id)}` : null, fetcher,
    )
    // Its name, for someone who sees its charges and nothing else of it.
    const chargesOnly = seesCharges && !seesClient && !seesRecords
    const { data: chargesBody, isLoading: chargesLoading, mutate: reloadCharges } = useSWR<{ data: { client: (ClientName & { id: string }) | null } }>(
        chargesOnly ? `/api/charges?clientId=${encodeURIComponent(id)}&status=all&limit=1` : null, fetcher,
    )

    const back = seesClient ? { href: '/dashboard/clients', label: modules.label('clients') }
        : seesRecords ? { href: '/dashboard/records', label: modules.label('records') }
            : { href: '/dashboard/costs?tab=charges', label: t('costs_tab_charges') }
    // While it loads: its header and back link, as when it doesn't load, so
    // nothing moves when it comes. It was the old spinner (PR 190).
    const waiting = (
        <Page>
            <PageHeader title={modules.label('clients')} back={back} />
            <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
        </Page>
    )
    if (!viewer) return waiting
    if (!seesClient && !seesRecords && !seesCharges) return <AccessDenied />
    if ((clientLoading && !clientBody) || (sectionsLoading && !sectionsBody) || (chargesLoading && !chargesBody)) return waiting

    const client = clientBody?.data
    // In the page's language, from whichever part of it they may see (PR 416).
    const named = client ?? sectionsBody?.data.client ?? chargesBody?.data.client
    const name = named ? clientName(named, locale) : undefined
    const sections = sectionsBody?.data.sections ?? []
    // Its details didn't load, though its name came with its sections: said, not left out.
    const detailsFailed = seesClient && !clientBody
    // Its sections didn't load: not "none", which would have the form start a first one.
    const sectionsFailed = seesRecords && !sectionsBody
    // Its HQ, with a map link to its pin; a client the release before added has its own location fields until it has one.
    const hqOf = (c: Client) => {
        const hq = c.locations[0]
        if (!hq) return c.locationLink
            ? <a href={c.locationLink} target="_blank" rel="noopener noreferrer"><bdi>{c.locationName}</bdi><span className="ui-visually-hidden"> {t('ui_opens_new_tab')}</span></a>
            : <bdi>{c.locationName}</bdi>
        if (hq.latitude === null || hq.longitude === null) return <><bdi>{hq.name}</bdi> <StatusBadge tone="problem">{t('locations_needs_pin')}</StatusBadge></>
        return <a href={googleMapsLink(hq.latitude, hq.longitude)} target="_blank" rel="noopener noreferrer"><bdi>{hq.name}</bdi><span className="ui-visually-hidden"> {t('ui_opens_new_tab')}</span></a>
    }
    // Back in use, from its page (CLIENTS_PLAN.md §4.3).
    const restore = async () => {
        setRestoring(true)
        try {
            const res = await fetch('/api/clients', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, restore: true }) })
            const body = await res.json().catch(() => ({}))
            if (!res.ok) showToast(body.error || t('error_generic'), 'error')
            else {
                showToast(t('clients_restored_done'), 'success')
                void reloadClient()
                // Its tax position is read again too: it said the client was archived, which kept
                // Upload from the tax portal away until the page was opened again (PR 316).
                void mutate(key => Array.isArray(key) && key[1] === id && typeof key[0] === 'string' && key[0].startsWith('/api/tax-claims?'))
            }
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setRestoring(false)
        }
    }
    // Archived as it had tasks or records when it was deleted: kept with them, and given nothing new.
    // Its sections say so too, for whoever may add records but not see clients. Its details,
    // once loaded, say it first: Restore reloads them, not its sections.
    const archived = client ? !!client.archivedAt : !!sectionsBody?.data.client.archived

    if (!name) {
        const missing = (clientError as { status?: number } | undefined)?.status === 404 || (sectionsError as { status?: number } | undefined)?.status === 404
            // Not one of their company's charges' clients.
            || (chargesOnly && !!chargesBody && !chargesBody.data.client)
        return (
            <Page>
                <PageHeader title={modules.label('clients')} back={back} />
                <div className="ui-panel">
                    {missing
                        ? <EmptyState icon={StorefrontIcon} title={t('client_not_found')} />
                        : <EmptyState icon={WarningCircleIcon} title={t('client_load_failed')} action={<Button onClick={() => { void reloadClient(); void reloadSections(); void reloadCharges() }}>{t('try_again')}</Button>} />}
                </div>
            </Page>
        )
    }

    return (
        <Page>
            <PageHeader
                title={archived ? <span className="ui-title-with-badge"><bdi>{name}</bdi><StatusBadge tone="neutral">{t('clients_archived_badge')}</StatusBadge></span> : <bdi>{name}</bdi>}
                back={back}
                // Archived, it takes nothing new (CLIENTS_PLAN.md §4.3): Restore, for whoever may delete, as it undoes archiving.
                action={archived
                    ? can('clients.delete') && <Button variant="primary" icon={ArrowCounterClockwiseIcon} busy={restoring} onClick={() => { void restore() }}>{t('clients_restore')}</Button>
                    : <>
                        {canPreview && client?.previewAvailable && <OpenClientPortalPreview clientId={id} />}
                        {seesRecords && !sectionsFailed && can('records.contribute') && <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{t('records_add')}</Button>}
                    </>}
            />

            {client && (
                <Card
                    title={t('client_details')}
                    // Its tasks, on the Tasks page filtered to it (CLIENTS_PLAN.md §3.6), and its
                    // obligations on theirs, in place of a section of its own (DESIGN.md §5.5).
                    actions={(
                        <span className="ui-section-actions">
                            <SectionLink href={`/dashboard/tasks?clientId=${encodeURIComponent(id)}`}>{t('clients_view_tasks')}</SectionLink>
                            {seesObligations && <SectionLink href={`/dashboard/obligations?clientId=${encodeURIComponent(id)}`}>{t('clients_view_obligations')}</SectionLink>}
                        </span>
                    )}
                >
                    <Details items={[
                        { label: t('client_owner_name'), value: <bdi>{ownerName(client, locale)}</bdi> },
                        // A link in a line of text, so it's 44px under a finger on a phone (DESIGN.md §5.2, PR 327).
                        { label: t('client_mobile_number'), value: <a className="ui-text-link" href={`tel:${client.mobileNumber.replace(/[^0-9+]/g, '')}`}><bdi>{client.mobileNumber}</bdi></a> },
                        ...(client.taxNumber ? [{ label: t('client_tax_number'), value: <bdi dir="ltr">{client.taxNumber}</bdi> }] : []),
                        { label: t('client_hq'), value: hqOf(client) },
                    ]} />
                </Card>
            )}

            {detailsFailed && (
                <Card title={t('client_details')}>
                    <EmptyState icon={WarningCircleIcon} title={t('client_details_failed')} action={<Button onClick={() => { void reloadClient() }}>{t('try_again')}</Button>} />
                </Card>
            )}

            {/* What it owes on the tax portal, from the portal's file (CLIENT_PORTAL_PLAN.md §3.5).
                Made again for another client, so one client's figures never stand in for the next's while those load. */}
            {/* Its responsible accountant at the section's foot, picked by whoever holds Pick a client's responsible accountant
                (PR 343, LATER_CHANGES_PLAN.md §7.43); for whoever picks without seeing the tax position, on its own. */}
            {seesTax && <TaxPosition key={id} clientId={id} manages={can('tax.manage')} picks={can('clients.pick_accountant')} editsProfile={person => editsProfile({ can, viewer, person })} />}
            {!seesTax && features.has('TAX_POSITION') && can('clients.pick_accountant') && (
                <AccountantCard key={`accountant-${id}`} clientId={id} archived={archived} editsProfile={person => editsProfile({ can, viewer, person })} />
            )}
            {/* Its own key beside Tax position's: two with one key are drawn over and over. Another client's page starts afresh. */}
            {seesPeople && <ClientPeople key={`people-${id}`} clientId={id} archived={archived} />}

            {seesLocations && (
                <Section
                    title={modules.label('locations')}
                    action={!archived && can('locations.create') && <Button size="sm" icon={MapPinPlusIcon} onClick={() => setAddingLocation(true)}>{t('locations_add')}</Button>}
                >
                    {client && client.locations.length === 0 && <p className="ui-hint">{t('locations_no_hq')}</p>}
                    <LocationsList
                        clientId={id}
                        adding={!archived && addingLocation && can('locations.create')}
                        onAddingChange={archived ? undefined : setAddingLocation}
                        // Its HQ, in its details, may have moved.
                        onChanged={() => { void reloadClient() }}
                    />
                </Section>
            )}

            {/* What it owes for its tasks' costs, and Mark collected (§6.4). */}
            {seesCharges && <ChargesList client={{ id, name }} />}

            {sectionsFailed && (
                <Section title={modules.label('records')}>
                    <div className="ui-panel">
                        <EmptyState icon={WarningCircleIcon} title={t('records_load_failed')} action={<Button onClick={() => { void reloadSections() }}>{t('try_again')}</Button>} />
                    </div>
                </Section>
            )}
            {seesRecords && !sectionsFailed && (
                <>
                    {/* Its latest, then its sections, each on a page of its own (§9.1). */}
                    <Section title={modules.label('records')} action={<SectionLink href={`/dashboard/records?clientId=${encodeURIComponent(id)}`}>{t('records_view_all')}</SectionLink>}>
                        <RecordsList
                            clientId={id}
                            recent
                            sections={sections}
                            adding={!archived && adding && can('records.contribute')}
                            onAddingChange={archived ? undefined : setAdding}
                            onChanged={() => { void reloadSections() }}
                            openRecordId={openRecordId}
                        />
                    </Section>
                    {/* A renamed or deleted section changes the records listed above too. */}
                    <SectionsCard clientId={id} clientName={name} sections={sections} archived={archived} sharingEnabled={sectionsBody?.data.sharingEnabled} onChanged={() => {
                        void reloadSections()
                        void mutate(key => Array.isArray(key) && typeof key[0] === 'string' && key[0].startsWith('/api/records?'))
                    }} />
                </>
            )}
        </Page>
    )
}
