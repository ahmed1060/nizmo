'use client'

import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import {
    ArticleIcon, BuildingOfficeIcon, BuildingsIcon, CalendarXIcon, EyeIcon, FileIcon, FolderIcon, HourglassIcon, PencilSimpleIcon, TrashIcon, WarningCircleIcon,
} from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { companyLabel } from '@/lib/company-name'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import {
    Button, ButtonLink, ConfirmDialog, DataList, EmptyState, ExpiryBadge, ExpiryDate, Field, FilterBar, Icon, ItemTitle, ListCard, Pager, pageInRange, RowMenu, Rows, SearchInput, SearchSelect, Select,
    StatusBadge, type Column, type MenuItem,
} from '@/components/ui'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { useCan, useViewer } from '@/lib/useCan'
import { useFeatures } from '@/lib/features/useFeatures'
import { countOf } from '@/lib/plural'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import { recordsFilter, type RecordsFilter } from '@/lib/record-expiry'
import { isFilterPeriod } from '@/lib/appraisal-period'
import { PeriodSelect } from '@/components/filters/PeriodSelect'
import RecordDialog from './RecordDialog'
import RecordForm from './RecordForm'
import RenewalDialog from './RenewalDocument'
import { SECTION_KIND_ICON } from './SectionKind'
import { CLIENT_PAGE_LIMIT, clientName, type ClientName } from '@/lib/client-list'
import { authorName, formatDay, formatMoment, type RecordItem, type SectionItem } from './types'

const LIMIT = 20
/** One client's records have these two alone: Reminder due and Archived are of every client's. */
const EXPIRIES = ['soon', 'expired']

/**
 * Records in a list (CLIENTS_PLAN.md §0.2): on the Records page, every
 * client's, with the client named on each, or one client's where its page's
 * View all records opened it, with a filter by section; on a section's page,
 * that section's (§9.1); on a client's page, its latest 5, a row each, with
 * no search or filters. Opening, editing and deleting a record work the same
 * in all of them.
 */
/** How long until an instant, from now; none once it's passed. */
const msUntil = (iso: string) => Math.max(0, Date.parse(iso) - Date.now())

export default function RecordsList({ clientId, sections = [], adding = false, onAddingChange, onChanged, openRecordId, linkedCompanyId, section, recent = false, only }: {
    /** One client's records; none for every client's. */
    clientId?: string
    /** That client's sections, for the filter and the form. */
    sections?: SectionItem[]
    /** Whether the add form is open, for a page whose header has the button. */
    adding?: boolean
    /** Opens or closes the add form. */
    onAddingChange?: (open: boolean) => void
    /** After a record is added, changed or deleted: a section's count may have moved. */
    onChanged?: () => void
    /** A record to open on arrival, from the link in its reminder. */
    openRecordId?: string | null
    /** The company a reminder's link names, until the top bar has it in view. */
    linkedCompanyId?: string | null
    /** One of that client's sections, on its own page. */
    section?: SectionItem
    /** That client's latest alone, on its page. */
    recent?: boolean
    /** On the Records page, the one client it's filtered to: its name, once it's known, whether it's archived, and how to list every client's again. */
    only?: { id: string; name?: ClientName; archived?: boolean; clear: () => void }
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { can } = useCan()
    const { selectedCompanyId } = useCompany()
    const showClient = !clientId
    const companyId = linkedCompanyId || selectedCompanyId

    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    // A client's page has other lists beside it, so each names its own there.
    const own = clientId ? 'records.' : ''
    const [page, setPage] = useAddressPage(`${own}page`)
    const { query, setQuery, search, clearSearch } = useAddressSearch(`${own}search`, setPage)
    const [asked, setExpiry] = useAddressState<string>(`${own}expiry`, '', raw => (clientId ? EXPIRIES.includes(raw) : recordsFilter(raw) !== null))
    const expiry: RecordsFilter | '' = recordsFilter(asked) ?? ''
    const [askedPeriod, setExpiredIn] = useAddressState<string>('expiredIn', '', isFilterPeriod)
    const [sectionId, setSectionId] = useAddressState<string>(`${own}section`, '', raw => sections.some(s => s.id === raw))
    const [viewing, setViewing] = useState<RecordItem | null>(null)
    const [editing, setEditing] = useState<RecordItem | null>(null)
    const [deleting, setDeleting] = useState<RecordItem | null>(null)

    const ofClient = clientId ?? only?.id
    // The month a company report's expired records fell in (LATER_CHANGES_PLAN.md §7.73): on every client's, with Expired alone.
    const expiredIn = !ofClient && expiry === 'expired' ? askedPeriod : ''
    const ofSection = section?.id ?? (ofClient ? sectionId : '')
    const params = new URLSearchParams({ page: String(recent ? 1 : page), limit: String(recent ? CLIENT_PAGE_LIMIT : LIMIT) })
    if (recent) params.set('recent', '1')
    if (search && !recent) params.set('search', search)
    if (expiry && !recent) params.set('expiry', expiry)
    if (expiredIn) params.set('expiredIn', expiredIn)
    if (ofClient) params.set('clientId', ofClient)
    if (ofSection && !recent) params.set('sectionId', ofSection)
    if (!ofClient && companyId) params.set('companyId', companyId)
    const listUrl = `/api/records?${params}`
    // Of one client, the client decides the company; of every client, a Super
    // Admin's chosen one does, and another's rows mustn't linger.
    const scope = ofClient ?? companyId
    const { data: scoped, error, isLoading, isValidating, mutate } = useSWR(scopedKey(listUrl, scope), scopedFetcher, { keepPreviousData: true })
    const result = forScope(scoped, scope)
    const failed = loadFailed(scoped, error, listUrl)
    const records: RecordItem[] = failed ? [] : result?.data?.data || []
    const totalPages: number = result?.data?.totalPages || 0
    const total: number = result?.data?.total || 0

    // Its expiry badges and filter are of the company's day (or the soonest
    // to end, across companies): reloaded once the next day starts.
    const dayEndsAt: string | undefined = result?.data?.dayEndsAt
    useEffect(() => {
        if (!dayEndsAt) return
        const timer = setTimeout(() => { void mutate() }, msUntil(dayEndsAt) + 1000)
        return () => clearTimeout(timer)
    }, [dayEndsAt, mutate])

    // The Records page lets go of the client it's filtered to, and its section goes with it.
    useCompanyChange(companyId, () => { setPage(1); if (!clientId) setSectionId('') })
    // A record open in a dialog is the last company's once a Super Admin
    // picks another: closed, so it can't be edited or deleted unseen.
    useAdjustOnChange([scope], () => { setViewing(null); setEditing(null); setDeleting(null) })
    useAdjustOnChange([totalPages], () => setPage(p => pageInRange(p, totalPages)))
    // A section that's gone from the client's list can't stay picked.
    useAdjustOnChange([sections.map(s => s.id).join(',')], () => setSectionId(id => (id && !sections.some(s => s.id === id) ? '' : id)))

    // The record a reminder links to, opened once it's fetched: on its own
    // client's page only, never over another client's records.
    const opened = useRef<string | null>(null)
    useEffect(() => {
        if (!openRecordId || opened.current === openRecordId) return
        opened.current = openRecordId
        fetchRetrying(`/api/records?id=${encodeURIComponent(openRecordId)}`)
            .then(r => (r.ok ? r.json() : null))
            .then((body: { data?: RecordItem } | null) => { if (body?.data && (!clientId || body.data.client.id === clientId)) setViewing(body.data) })
            .catch(() => { /* the list is still there to find it in */ })
    }, [openRecordId, clientId])

    const filtersOn = (expiry ? 1 : 0) + (expiredIn ? 1 : 0) + (sectionId ? 1 : 0) + (only ? 1 : 0)
    const resetFilters = () => { clearSearch(); setExpiry(''); setExpiredIn(''); setSectionId(''); only?.clear(); setPage(1) }
    const changed = () => { void mutate(); onChanged?.() }

    const canEdit = can('records.contribute')
    const canDelete = can('records.delete')
    // A renewal (LATER_CHANGES_PLAN.md §7.62) is asked for by whoever may send
    // task requests, and completed by whoever adds and edits records. Never a
    // Super Admin, who sends neither.
    const superAdmin = useViewer()?.role === 'SUPER_ADMIN'
    const features = useFeatures()
    const canRenew = !superAdmin && features.has('TASKS') && can('task_requests.create')
    const canComplete = !superAdmin && canEdit
    const [completing, setCompleting] = useState<RecordItem | null>(null)

    const confirmDelete = async () => {
        if (!deleting) return
        try {
            const res = await fetch(`/api/records?id=${encodeURIComponent(deleting.id)}`, { method: 'DELETE' })
            const body = await res.json().catch(() => null)
            if (!res.ok) {
                showToast(body?.error || t('error_generic'), 'error')
                return
            }
            showToast(t('records_deleted'), 'success')
            if (viewing?.id === deleting.id) setViewing(null)
            changed()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setDeleting(null)
        }
    }

    const menu = (r: RecordItem): MenuItem[] => [
        { key: 'view', label: t('records_view'), icon: EyeIcon, onSelect: () => setViewing(r) },
        ...(canEdit ? [{ key: 'edit', label: t('records_edit'), icon: PencilSimpleIcon, onSelect: () => setEditing(r) }] : []),
        ...(canDelete ? [{ key: 'delete', label: t('records_delete'), icon: TrashIcon, danger: true, onSelect: () => setDeleting(r) }] : []),
    ]
    const actions = (r: RecordItem) => (
        <span className="ui-row-actions">
            <RowMenu label={t('ui_more_actions_for').replace('{name}', r.content.slice(0, 40))} tooltip={t('ui_more_actions')} items={menu(r)} />
        </span>
    )
    const title = (r: RecordItem) => (
        <button type="button" className="ui-item-button ui-clamp" dir="auto" onClick={() => setViewing(r)}>{r.content}</button>
    )
    const relativeExpiry = (r: RecordItem) => {
        if (r.daysToExpiry === undefined) return null
        if (r.daysToExpiry === 0) return t('records_expires_today')
        const key = r.daysToExpiry < 0 ? 'records_expired_ago' : 'records_expires_in'
        return t(key).replace('{days}', countOf(t, locale, Math.abs(r.daysToExpiry), 'days'))
    }
    const expiryText = (r: RecordItem) => {
        if (!r.expiryDate) return t('records_no_expiry')
        const timing = relativeExpiry(r)
        // How far it is goes under the date, never joined to it with " · " (§7.45).
        return timing ? <ItemTitle title={formatDay(r.expiryDate, locale)} detail={timing} /> : formatDay(r.expiryDate, locale)
    }
    /** Where its renewal stands, in place of its expiry badge, as the approved mockup shows it (§7.62). */
    const renewalBadge = (r: RecordItem) => r.renewal === 'awaiting_issue'
        ? <StatusBadge tone="waiting">{t('records_awaiting_issue')}</StatusBadge>
        : r.renewal === 'waiting'
            // A link to the request for whoever may open it (PR 558), plain text otherwise.
            ? r.renewalRequestId
                ? <Link href={`/dashboard/requests/task-requests/${encodeURIComponent(r.renewalRequestId)}`} prefetch={false} className="ui-badge-link"><StatusBadge tone="waiting">{t('records_renewal_waiting')}</StatusBadge></Link>
                : <StatusBadge tone="waiting">{t('records_renewal_waiting')}</StatusBadge>
            : r.renewal === 'in_progress' ? <StatusBadge tone="progress">{t('records_renewal_in_progress')}</StatusBadge> : null
    const renewalAction = (r: RecordItem) => r.renewal === 'awaiting_issue'
        ? canComplete ? <Button size="sm" onClick={() => setCompleting(r)}>{t('records_complete_renewal')}</Button> : null
        : !r.renewal && r.expiry && canRenew && !r.clientArchived
            ? <ButtonLink size="sm" prefetch={false} href={`/dashboard/requests/task-requests/new?record=${encodeURIComponent(r.id)}`}>{t('records_renew')}</ButtonLink>
            : null
    // A renewal under way shows, with its action, even once its expiry date was cleared (Codex on PR 558).
    const expires = (r: RecordItem) => r.expiryDate || r.renewal
        ? <span className="ui-renewal-cell">
            {r.renewal
                ? <span className="ui-expiry"><span className="ui-expiry-date">{expiryText(r)}</span>{renewalBadge(r)}</span>
                : <ExpiryDate state={r.expiry}>{expiryText(r)}</ExpiryDate>}
            {renewalAction(r)}
        </span>
        : <span className="ui-item-detail">{t('records_no_expiry')}</span>
    const client = (r: RecordItem) => (
        <ItemTitle
            title={<Link href={`/dashboard/clients/${r.client.id}`} prefetch={false} className="ui-item-link"><bdi>{clientName(r.client, locale)}</bdi></Link>}
            detail={companyLabel(locale, r.client.company, r.client.companyAr)}
            detailIcon={r.client.company ? BuildingsIcon : undefined}
        />
    )
    const files = (r: RecordItem) => r.files.length ? <span className="ui-chip">{countOf(t, locale, r.files.length, 'files')}</span> : null
    // A name and a date, each on one line, beside a record's longer text.
    const added = (r: RecordItem) => <div className="ui-nowrap"><ItemTitle title={authorName(r.createdBy, r.createdBySuperAdmin, t, locale)} detail={formatMoment(r.createdAt, locale)} /></div>

    const columns: Column<RecordItem>[] = [
        { key: 'record', header: t('records_col_record'), cell: r => section ? <ItemTitle title={title(r)} /> : <ItemTitle title={title(r)} detail={<bdi>{r.section.title}</bdi>} detailIcon={FolderIcon} /> },
        ...(showClient ? [{ key: 'client', header: t('records_col_client'), cell: client }] : []),
        { key: 'expires', header: t('records_col_expires'), cell: expires },
        // Text records have none (§9.1).
        ...(section?.kind === 'TEXT' ? [] : [{ key: 'files', header: t('records_col_files'), cell: files }]),
        { key: 'added', header: t('records_col_added'), cell: added },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: actions },
    ]

    const expiryOptions = [
        { value: '', label: t(showClient ? 'records_all' : 'records_expiry_any') },
        { value: 'soon', label: t('records_expiry_soon') },
        { value: 'expired', label: t('records_expiry_expired') },
        ...(showClient ? [
            { value: 'alert-soon', label: t('records_expiry_reminder_window') },
            { value: 'archived', label: t('records_archived_clients') },
        ] : []),
    ]

    const empty = failed
        ? <EmptyState icon={WarningCircleIcon} title={t('records_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
        : !recent && (filtersOn > 0 || search)
            ? <EmptyState icon={ArticleIcon} title={t('records_none_found')} action={<Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>} />
            : <EmptyState
                icon={ArticleIcon}
                title={t('records_none')}
                action={canEdit && onAddingChange ? <Button variant="primary" onClick={() => onAddingChange(true)}>{t('records_add')}</Button> : undefined}
            />

    // A client's latest: which record, its section, and when it expires, with where its renewal stands (§9.1).
    const latest = records.length === 0
        ? <div className="ui-panel">{empty}</div>
        : (
            <Rows label={t('records_latest')}>
                {records.map(r => (
                    <li key={r.id}>
                        <div className="ui-row">
                            <span className="ui-row-main">
                                <span className="ui-item-title">{title(r)}</span>
                                <span className="ui-item-detail"><Icon icon={SECTION_KIND_ICON[r.section.kind]} size={16} directional={r.section.kind === 'TEXT'} /><bdi>{r.section.title}</bdi></span>
                            </span>
                            <span className="ui-row-end">
                                <span className="ui-item-detail">{r.expiryDate ? formatDay(r.expiryDate, locale) : t('records_no_expiry')}</span>
                                {renewalBadge(r) ?? <ExpiryBadge state={r.expiry} />}
                            </span>
                        </div>
                    </li>
                ))}
            </Rows>
        )

    return (
        <>
            {!recent && <FilterBar
                search={<Field label={t('records_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('records_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                {only && (
                    <Field label={t('records_col_client')} hideLabel>{p => (
                        <Select {...p} icon={BuildingsIcon} value={only.id} onChange={e => { if (!e.target.value) { setSectionId(''); only.clear(); setPage(1) } }}
                            options={[{ value: '', label: t('filter_all_clients') }, { value: only.id, label: only.name ? clientName(only.name, locale) : t('records_col_client') }]} />
                    )}</Field>
                )}
                {!section && ofClient && sections.length > 0 && (
                    <Field label={t('records_section')} hideLabel>{p => (
                        <SearchSelect {...p} icon={FolderIcon} value={sectionId} onValueChange={v => { setSectionId(v); setPage(1) }}
                            options={[{ value: '', label: t('records_all_sections') }, ...sections.map(s => ({ value: s.id, label: s.title }))]} />
                    )}</Field>
                )}
                <Field label={t('records_col_expires')} hideLabel>{p => (
                    <Select {...p} icon={HourglassIcon} value={expiry} onChange={e => { setExpiry(e.target.value); setExpiredIn(''); setPage(1) }} options={expiryOptions} />
                )}</Field>
                {/* Here only while a link put it on, to say so and be cleared. */}
                {expiredIn && <PeriodSelect about={t('records_expired_when')} value={expiredIn} onChange={period => { setExpiredIn(period); setPage(1) }} />}
            </FilterBar>}

            {isLoading && !result && !failed
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('records_loading')} /></div>
                : recent ? latest : (
                    <DataList
                        caption={t('records')}
                        columns={columns}
                        rows={records}
                        rowKey={r => r.id}
                        card={r => (
                            <ListCard
                                title={title(r)}
                                status={renewalBadge(r) ?? <ExpiryBadge state={r.expiry} />}
                                details={[
                                    ...(section ? [] : [{ icon: FolderIcon, text: <bdi>{r.section.title}</bdi> }]),
                                    ...(showClient ? [{ icon: BuildingsIcon, text: <Link href={`/dashboard/clients/${r.client.id}`} prefetch={false} className="ui-item-link"><bdi>{clientName(r.client, locale)}</bdi></Link> }] : []),
                                    // Its company, in a Super Admin's view of every company's, as in the table:
                                    // two may have clients of the same name (Codex on #82).
                                    ...(showClient && r.client.company ? [{ icon: BuildingOfficeIcon, text: <bdi>{companyLabel(locale, r.client.company, r.client.companyAr)}</bdi> }] : []),
                                    { icon: r.expiryDate ? CalendarXIcon : HourglassIcon, text: expiryText(r) },
                                    ...(r.files.length ? [{ icon: FileIcon, text: countOf(t, locale, r.files.length, 'files') }] : []),
                                ]}
                                foot={<><span className="ui-item-detail">{authorName(r.createdBy, r.createdBySuperAdmin, t, locale)}</span>{renewalAction(r)}{actions(r)}</>}
                            />
                        )}
                        footer={<Pager page={page} pageCount={totalPages} onPage={setPage} summary={countOf(t, locale, total, 'records')} />}
                        empty={empty}
                    />
                )}

            <RecordDialog
                record={viewing}
                onClose={() => setViewing(null)}
                showClient={showClient}
                onEdit={canEdit && viewing ? () => { setEditing(viewing); setViewing(null) } : undefined}
                onDelete={canDelete && viewing ? () => setDeleting(viewing) : undefined}
            />
            {/* To this client, or on the Records page to the one it's filtered to, or the one chosen in the form: an archived one takes nothing new (§4.3). */}
            <RecordForm open={adding} onClose={() => onAddingChange?.(false)} clientId={only?.archived ? undefined : ofClient} sections={clientId ? sections : undefined} sectionId={section?.id} onSaved={changed} />
            <RecordForm
                open={!!editing}
                onClose={() => setEditing(null)}
                clientId={editing?.client.id ?? clientId}
                // On the Records page the form loads the record's client's
                // sections, to move it to another, and says if they don't load.
                sections={clientId ? sections : undefined}
                record={editing}
                onSaved={changed}
            />
            <RenewalDialog record={completing} onClose={() => setCompleting(null)} onSaved={changed} />
            {/* Asked from a row's menu, or over the record's own dialog, which it stays above. */}
            <ConfirmDialog
                open={!!deleting}
                title={t('records_delete')}
                body={`${t('records_delete_question')} ${t('undone_warning_plain')}`}
                confirmLabel={t('records_delete')}
                danger
                onConfirm={confirmDelete}
                onCancel={() => setDeleting(null)}
            />
        </>
    )
}
