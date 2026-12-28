'use client'

import { useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import {
    ArchiveIcon, ArrowCounterClockwiseIcon, BuildingsIcon, CircleDashedIcon, HourglassIcon, MapPinIcon, PencilSimpleIcon,
    StarIcon, StorefrontIcon, TagIcon, TrashIcon, WarningCircleIcon,
} from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn } from '@/lib/company-name'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import {
    Button, ConfirmDialog, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Pager, pageInRange, RowMenu, SearchInput, SearchSelect, Select, StatusBadge,
    type Column, type MenuItem,
} from '@/components/ui'
import type { TranslationKey } from '@/lib/translations'
import type { LocationAction } from '@/lib/locations'
import { CLIENT_PAGE_LIMIT, clientName } from '@/lib/client-list'
import { googleMapsLink } from '@/lib/attendance/geo'
import { locationActions, locationLabel } from '@/lib/locations'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { useCan } from '@/lib/useCan'
import { countOf } from '@/lib/plural'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressFlag, useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import LocationForm from './LocationForm'
import { useClientOptions } from './useClientOptions'
import type { LocationItem } from './types'

const LIMIT = 20
const SHARED = 'shared'

/**
 * Locations in a list (CLIENTS_PLAN.md §2.4): on the Locations page, every
 * client's and the shared ones, with a filter by client; on a client's
 * page, that client's, 5 at a time. Each client's HQ is marked and listed first. A
 * location whose pin isn't placed yet says so: no task can use it until it
 * is (§2.8). Search, the archived ones, and editing, archiving and making a
 * location the HQ work the same in both, as does deleting one no task has
 * used (LATER_CHANGES_PLAN.md §7.21, PR 450). A location's check radius
 * isn't listed: it's its own form's alone (§7.22).
 */
export default function LocationsList({ clientId, adding = false, onAddingChange, onChanged }: {
    /** One client's locations; none for every client's and the shared ones. */
    clientId?: string
    /** Whether the add form is open, for a page whose header has the button. */
    adding?: boolean
    /** Opens or closes the add form. */
    onAddingChange?: (open: boolean) => void
    /** After a location is added or changed: the client's HQ may have moved. */
    onChanged?: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { can } = useCan()
    const { data: session } = useSession()
    const { selectedCompanyId } = useCompany()
    const superAdmin = (session?.user as { role?: string } | undefined)?.role === 'SUPER_ADMIN'
    const onePage = !clientId
    // Every company's, each with its company named: a Super Admin who hasn't picked one.
    const everyCompany = onePage && superAdmin && !selectedCompanyId

    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    // A client's page has other lists beside it, so each names its own there.
    const own = clientId ? 'locations.' : ''
    const [page, setPage] = useAddressPage(`${own}page`)
    const { query, setQuery, search, clearSearch } = useAddressSearch(`${own}search`, setPage)
    const [forClient, setForClient] = useAddressState<string>(`${own}client`, '')
    const [archived, setArchived] = useAddressFlag(`${own}archived`)
    const [editing, setEditing] = useState<LocationItem | null>(null)
    const [toArchive, setToArchive] = useState<LocationItem | null>(null)
    const [toDelete, setToDelete] = useState<LocationItem | null>(null)

    const params = new URLSearchParams({ page: String(page), limit: String(clientId ? CLIENT_PAGE_LIMIT : LIMIT) })
    if (search) params.set('search', search)
    if (archived) params.set('archived', '1')
    if (clientId) params.set('clientId', clientId)
    else if (forClient) params.set('clientId', forClient)
    if (onePage && selectedCompanyId) params.set('companyId', selectedCompanyId)
    const listUrl = `/api/locations?${params}`
    // On a client's page the client decides the company; on the Locations
    // page, a Super Admin's chosen one does, and another's rows mustn't linger.
    const scope = clientId ?? selectedCompanyId
    const { data: scoped, error, isLoading, isValidating, mutate } = useSWR(scopedKey(listUrl, scope), scopedFetcher, { keepPreviousData: true })
    const result = forScope(scoped, scope)
    const failed = loadFailed(scoped, error, listUrl)
    const locations: LocationItem[] = failed ? [] : result?.data?.data || []
    const totalPages: number = result?.data?.totalPages || 0
    const total: number = result?.data?.total || 0
    // For the form's hint, sent to whoever may add or edit locations (§7.22).
    const defaultRadius: number | undefined = result?.data?.defaultRadiusMeters

    // The filter by client, for whoever may see the clients.
    const clients = useClientOptions(onePage && can('clients.view'), true)

    useCompanyChange(selectedCompanyId, () => { setPage(1); setForClient('') })
    // A location open in the form is the last company's once a Super Admin
    // picks another: closed, so it can't be changed unseen.
    useAdjustOnChange([scope], () => { setEditing(null); setToArchive(null); setToDelete(null); onAddingChange?.(false) })
    useAdjustOnChange([totalPages], () => setPage(p => pageInRange(p, totalPages)))

    const filtersOn = (forClient ? 1 : 0) + (archived ? 1 : 0)
    const resetFilters = () => { clearSearch(); setForClient(''); setArchived(false); setPage(1) }
    const changed = () => { void mutate(); onChanged?.() }

    const canAdd = can('locations.create')
    // Split from Manage locations (PR 377): editing one and making it an HQ,
    // and archiving or restoring one; and deleting one no task has used, a
    // permission of its own (PR 450).
    const canEdit = can('locations.edit')
    const canArchive = can('locations.archive')
    const canDelete = can('locations.delete')
    const changes = canEdit || canArchive || canDelete

    /** A change from the row's menu: making it the HQ, archiving it, or restoring it. */
    const change = async (l: LocationItem, body: { hq?: true; archived?: boolean }, done: TranslationKey) => {
        try {
            const res = await fetch('/api/locations', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: l.id, ...body }),
            })
            const answer = await res.json().catch(() => null)
            if (!res.ok) {
                showToast(answer?.error || t('error_generic'), 'error')
                return
            }
            showToast(t(done), 'success')
            changed()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    }

    // Returned, so the dialog shows it working until it's done.
    const confirmArchive = async () => {
        if (!toArchive) return
        await change(toArchive, { archived: true }, 'locations_archived')
        setToArchive(null)
    }

    /**
     * Deletes one no task has used, asked first. One a task took meanwhile
     * is kept, said in the page's language, and the list is read again, so
     * it's offered Archive in its place.
     */
    const remove = async (l: LocationItem) => {
        try {
            const res = await fetch(`/api/locations?id=${encodeURIComponent(l.id)}`, { method: 'DELETE' })
            const answer = await res.json().catch(() => null)
            if (!res.ok) {
                showToast(answer?.code === 'TASK_LOCATION_IN_USE' ? t('locations_delete_in_use') : answer?.error || t('error_generic'), 'error')
                if (answer?.code === 'TASK_LOCATION_IN_USE') changed()
                return
            }
            showToast(t('locations_deleted'), 'success')
            changed()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    }

    // Returned, so the dialog shows it working until it's done.
    const confirmDelete = async () => {
        if (!toDelete) return
        await remove(toDelete)
        setToDelete(null)
    }

    // Each as locationActions offers it: a client's HQ is replaced, never
    // archived, so another is made its HQ first.
    const item = (l: LocationItem, action: LocationAction): MenuItem => ({
        edit: { key: 'edit', label: t('locations_edit'), icon: PencilSimpleIcon, onSelect: () => setEditing(l) },
        hq: { key: 'hq', label: t('locations_set_hq'), icon: StarIcon, onSelect: () => { void change(l, { hq: true }, 'locations_hq_set') } },
        archive: { key: 'archive', label: t('locations_archive'), icon: ArchiveIcon, onSelect: () => setToArchive(l) },
        restore: { key: 'restore', label: t('locations_restore'), icon: ArrowCounterClockwiseIcon, onSelect: () => { void change(l, { archived: false }, 'locations_restored') } },
        delete: { key: 'delete', label: t('locations_delete'), icon: TrashIcon, danger: true, onSelect: () => setToDelete(l) },
    } satisfies Record<LocationAction, MenuItem>)[action]
    const menu = (l: LocationItem): MenuItem[] => locationActions(l, { edit: canEdit, archive: canArchive, delete: canDelete }).map(action => item(l, action))
    const actions = (l: LocationItem) => menu(l).length > 0 && (
        <span className="ui-row-actions">
            <RowMenu label={t('ui_more_actions_for').replace('{name}', l.name)} tooltip={t('ui_more_actions')} items={menu(l)} />
        </span>
    )

    const hq = (l: LocationItem) => l.isHq && <StatusBadge tone="neutral">{t('locations_hq')}</StatusBadge>
    const title = (l: LocationItem) => <><bdi>{l.name}</bdi>{hq(l)}</>
    // Its client's page for whoever may open it (clients/[id]), or "Shared"
    // for a place no client owns.
    const opensClient = can('clients.view') || can('records.view')
    const owner = (l: LocationItem) => !l.client
        ? t('locations_shared')
        : opensClient
            ? <Link href={`/dashboard/clients/${l.client.id}`} prefetch={false} className="ui-item-link"><bdi>{clientName(l.client, locale)}</bdi></Link>
            : <bdi>{clientName(l.client, locale)}</bdi>
    const pin = (l: LocationItem) => l.latitude === null || l.longitude === null
        ? <StatusBadge tone="problem">{t('locations_needs_pin')}</StatusBadge>
        : <a href={googleMapsLink(l.latitude, l.longitude)} target="_blank" rel="noopener noreferrer" className="ui-item-link">{t('locations_view_map')}<span className="ui-visually-hidden"> {t('ui_opens_new_tab')}</span></a>

    const columns: Column<LocationItem>[] = [
        {
            key: 'location', header: t('locations_col_location'),
            cell: l => onePage ? <ItemTitle title={title(l)} detail={owner(l)} detailIcon={l.client ? StorefrontIcon : TagIcon} /> : <ItemTitle title={title(l)} />,
        },
        ...(everyCompany ? [{ key: 'company', header: t('clients_col_company'), cell: (l: LocationItem) => <bdi>{companyNameIn(locale, l.company)}</bdi> }] : []),
        { key: 'pin', header: t('locations_col_pin'), cell: pin },
        ...(changes ? [{ key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: actions }] : []),
    ]

    const clientOptions = [
        { value: '', label: t('locations_filter_all') },
        { value: SHARED, label: t('locations_filter_shared') },
        ...clients.clients.map(c => ({ value: c.id, label: [c.name, c.company, c.archived && t('clients_archived_mark')].filter(Boolean).join(' · ') })),
    ]
    const statusOptions = [
        { value: '', label: t('locations_in_use') },
        { value: 'archived', label: t('locations_archived_status') },
    ]

    const empty = failed
        ? <EmptyState icon={WarningCircleIcon} title={t('locations_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
        : search || forClient
            ? <EmptyState icon={MapPinIcon} title={t('locations_none_found')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
            : archived
                ? <EmptyState icon={ArchiveIcon} title={t('locations_none_archived')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
                : <EmptyState
                    icon={MapPinIcon}
                    title={t('locations_none')}
                    action={canAdd && onAddingChange ? <Button variant="primary" onClick={() => onAddingChange(true)}>{t('locations_add')}</Button> : undefined}
                />

    return (
        <>
            <FilterBar
                search={<Field label={t('locations_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('locations_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                {onePage && (
                    <Field label={t('locations_filter_client')} hideLabel>{p => (
                        <SearchSelect {...p} icon={StorefrontIcon} value={forClient} onValueChange={v => { setForClient(v); setPage(1) }} options={clientOptions} />
                    )}</Field>
                )}
                <Field label={t('locations_filter_status')} hideLabel>{p => (
                    <Select {...p} icon={CircleDashedIcon} value={archived ? 'archived' : ''} onChange={e => { setArchived(e.target.value === 'archived'); setPage(1) }} options={statusOptions} />
                )}</Field>
            </FilterBar>

            {isLoading && !result && !failed
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('locations_loading')} /></div>
                : (
                    <DataList
                        caption={t('locations')}
                        columns={columns}
                        rows={locations}
                        rowKey={l => l.id}
                        card={l => (
                            <ListCard
                                title={<bdi>{l.name}</bdi>}
                                status={hq(l) || undefined}
                                details={[
                                    ...(onePage ? [{ icon: l.client ? StorefrontIcon : TagIcon, text: owner(l) }] : []),
                                    ...(everyCompany ? [{ icon: BuildingsIcon, text: <bdi>{companyNameIn(locale, l.company)}</bdi> }] : []),
                                    { icon: MapPinIcon, text: pin(l) },
                                ]}
                                foot={changes ? <>{actions(l)}</> : undefined}
                            />
                        )}
                        footer={<Pager page={page} pageCount={totalPages} onPage={setPage} summary={countOf(t, locale, total, 'locations')} />}
                        empty={empty}
                    />
                )}

            {/* To this client, or on the Locations page to the one chosen in the form. */}
            <LocationForm open={adding} onClose={() => onAddingChange?.(false)} clientId={clientId} onSaved={changed} defaultRadius={defaultRadius} />
            <LocationForm open={!!editing} onClose={() => setEditing(null)} location={editing} onSaved={changed} defaultRadius={defaultRadius} />
            <ConfirmDialog
                open={!!toArchive}
                title={t('locations_archive')}
                body={t('locations_archive_question').replace('{name}', toArchive ? locationLabel(toArchive.name, toArchive.client?.name) : '')}
                confirmLabel={t('locations_archive')}
                onConfirm={confirmArchive}
                onCancel={() => setToArchive(null)}
            />
            <ConfirmDialog
                open={!!toDelete}
                title={t('locations_delete')}
                body={t('locations_delete_question').replace('{name}', toDelete ? locationLabel(toDelete.name, toDelete.client?.name) : '')}
                confirmLabel={t('locations_delete')}
                danger
                onConfirm={confirmDelete}
                onCancel={() => setToDelete(null)}
            />
        </>
    )
}
