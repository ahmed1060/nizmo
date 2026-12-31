'use client'

import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { useSession } from 'next-auth/react'
import {
    ArchiveIcon, ArrowCounterClockwiseIcon, BuildingsIcon, CheckSquareIcon, CircleDashedIcon, HourglassIcon, MapPinIcon, PencilSimpleIcon, PhoneIcon, PlusIcon, StorefrontIcon, TranslateIcon, TrashIcon, UserIcon, UsersIcon, WarningCircleIcon,
} from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import PlaceFields from '@/components/locations/PlaceFields'
import {
    Button, ConfirmDialog, DataList, Dialog, EmptyState, Field, FilterBar, FormNote, ItemTitle, ListCard, ListNote, NameFields, Page, PageHeader, Pager, pageOf, Person, RowMenu, SearchInput, Select, StatusBadge, TextInput,
    type Column, type MenuItem,
} from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn, companyOptions } from '@/lib/company-name'
import { useToast } from '@/context/ToastContext'
import { useCompany } from '@/context/CompanyContext'
import { fetcher } from '@/lib/swr-fetcher'
import { useModules } from '@/lib/useModules'
import { useCan } from '@/lib/useCan'
import { countOf } from '@/lib/plural'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressFlag, useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import { draftOf, pinOfLink, readPlace, emptyPlace, type PlaceDraft, type PlaceErrors } from '@/lib/place-draft'
import { archivesInstead, deleteForGoodQuestion, deleteQuestionKey, deletedToastKey } from '@/lib/client-delete'
import type { TranslationKey } from '@/lib/translations'
import { savedName } from '@/lib/names/name-fields'
import { personName, type PersonNames } from '@/lib/names'
import { clientMatches, clientMissing, clientName, clientsInOrder, missingCount, ownerName } from '@/lib/client-list'
import {
    CLIENT_NAME_MAX, OWNER_NAME_MAX, clientMistakeText, clientNameErrors, clientRefusedField, missingNote, readyToSave,
    type ClientNameField, type ClientNames,
} from '@/lib/client-form'
import { TAX_NUMBER_MAX, taxNumberKey } from '@/lib/tax-number'

interface Client {
    id: string
    companyId: string
    name: string
    ownerName: string
    /** Its name and its owner's in Arabic (LATER_CHANGES_PLAN.md §3, PR 398). */
    nameAr: string | null
    ownerNameAr: string | null
    mobileNumber: string
    taxNumber?: string | null
    locationName: string
    locationLink: string | null
    /** Its HQ, if it has one yet. */
    locations: { id: string; name: string; latitude: number | null; longitude: number | null }[]
    company?: { name: string; nameAr?: string | null }
    /** Its responsible accountant, none where nobody at work is, and the others who work on it (CLIENTS_PLAN.md §9.2). */
    accountant?: PersonNames | null
    staff?: PersonNames[]
    archivedAt?: string | null
    /** It has tasks or records, so deleting it archives it instead (CLIENTS_PLAN.md §4.3), and it stays in the archive. */
    inUse?: boolean
    /** It has a tax position, so deleting it archives it too (CLIENT_PORTAL_PLAN.md §3.6). */
    hasTax?: boolean
    /** How many of its claims are open, for whoever may see tax positions. */
    taxClaims?: number
    /** It has people who can sign in, so deleting it archives it too (CLIENT_PORTAL_PLAN.md §3.6, PR 329). */
    hasPeople?: boolean
    /** How many, for whoever may manage who signs in for a client. */
    people?: number
    /** How many days old its figures are, where that's 30 or more, for whoever may see tax positions (CLIENT_PORTAL_PLAN.md §4.3). */
    taxDaysOld?: number
}

/** Its name and its owner's, each in English and in Arabic (PR 406), and its phone number. */
type ClientFormState = ClientNames & { mobileNumber: string; taxNumber: string }

const emptyForm: ClientFormState = { name: { en: '', ar: '' }, owner: { en: '', ar: '' }, mobileNumber: '', taxNumber: '' }
const LIMIT = 20

/**
 * A client's HQ in its form: the HQ it has, or, for one the release before
 * added, its own location fields, with the pin from its map link if it has
 * one there.
 */
function hqDraft(c: Client): PlaceDraft {
    const hq = c.locations?.[0]
    // Its name and pin: the client's form has no radius (LATER_CHANGES_PLAN.md §7.22).
    if (hq) return draftOf({ ...hq, radiusMeters: null })
    return { name: c.locationName, point: pinOfLink(c.locationLink ?? '') ?? '', radius: '' }
}
const sameDraft = (a: PlaceDraft, b: PlaceDraft) => a.name === b.name && a.point === b.point && a.radius === b.radius

// Why deleting for good was refused, in the reader's language: the server's
// codes (lib/api-errors.ts), its own words being English only.
const FOR_GOOD_REFUSALS: Record<string, TranslationKey> = {
    CLIENT_IN_USE: 'clients_delete_for_good_in_use',
    CLIENT_NOT_ARCHIVED: 'clients_delete_for_good_restored',
}

/**
 * The businesses the company works for (CLIENTS_PLAN.md §0.1), on the
 * building blocks (DESIGN.md §5): search, a table on computers and cards on
 * phones, and adding, editing and deleting one, for whoever may manage them.
 * Each client's own page holds its records (§0.2).
 */
export default function ClientsPage() {
    const { data: session } = useSession()
    const superAdmin = (session?.user as { role?: string } | undefined)?.role === 'SUPER_ADMIN'
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { selectedCompanyId } = useCompany()
    const modules = useModules()
    // The company's own name for its clients, if it has one: what the page's
    // buttons and messages say then, as a translated label would ignore it.
    const clientsName = modules.label('clients')
    const renamed = clientsName !== t('clients')
    const say = (key: 'clients_add' | 'clients_edit' | 'clients_delete' | 'clients_added' | 'clients_updated', ar: string, en: string) =>
        !renamed ? t(key) : locale === 'ar' ? ar.replace('{name}', clientsName) : en.replace('{name}', clientsName)
    const { can } = useCan()
    const sees = can('clients.view')
    // Each by its own permission (LATER_CHANGES_PLAN.md §2, PR 365):
    // restoring from the archive undoes archiving, so it's deleting's.
    const mayAdd = can('clients.create')
    const mayEdit = can('clients.edit')
    const mayDelete = can('clients.delete')

    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    const { query, setQuery, clearSearch } = useAddressSearch('search')
    const [asked, setPage] = useAddressPage()
    const [adding, setAdding] = useState(false)
    const [editing, setEditing] = useState<Client | null>(null)
    const [toDelete, setToDelete] = useState<Client | null>(null)
    // An archived one being deleted for good (CLIENT_PORTAL_PLAN.md §3.6).
    const [forGood, setForGood] = useState<Client | null>(null)
    // The archived ones, instead of those in use (CLIENTS_PLAN.md §4.3).
    const [archived, setArchived] = useAddressFlag('archived')
    // The names still missing a language, counted and listed for whoever may
    // edit clients, as they're the ones asked to add them (PR 407).
    const editsNames = mayEdit
    const [names, setNames] = useAddressState<'' | 'missing'>('names', '', raw => raw === 'missing')

    // Whoever sees every client finds the ones nobody answers for (CLIENTS_PLAN.md §9.2); one who sees only their own has none to look for.
    const seesAll = can('clients.view_all')
    const [askedTeam, setTeam] = useAddressState<'' | 'none'>('team', '', raw => raw === 'none')
    const team = seesAll ? askedTeam : ''

    // A Super Admin who hasn't picked a company sees every company's clients,
    // each with its company named: names are only unique within a company.
    const everyCompany = superAdmin && !selectedCompanyId
    const listParams = new URLSearchParams()
    if (superAdmin && selectedCompanyId) listParams.set('companyId', selectedCompanyId)
    if (archived) listParams.set('archived', '1')
    // Who's on each, for its column.
    listParams.set('team', '1')
    const listUrl = `/api/clients?${listParams}`
    const { data: result, error, isLoading, isValidating, mutate } = useSWR<{ data: Client[] }>(sees ? listUrl : null, fetcher)
    const failed = !result && !!error
    const all = result?.data ?? []
    const search = query.trim().toLowerCase()
    // Each name in either language, an Arabic page's in Arabic order (DESIGN.md §5.3, PR 407).
    const ordered = clientsInOrder(all, locale)
    const matching = ordered.filter(c => (!search || clientMatches(c, search)) && (names !== 'missing' || clientMissing(c).length > 0) && (team !== 'none' || !c.accountant))
    // The clients in use only: an archived one can't be edited until it's restored.
    const missingNames = editsNames && !archived ? missingCount(all) : 0
    // The page asked for, or the last there is now, as when the last client on it is deleted.
    const { shown: clients, page, pageCount } = pageOf(matching, asked, LIMIT)

    // Another company picked: what's open belongs to the last one, and Save
    // or Delete would still act on it.
    useCompanyChange(selectedCompanyId, () => { setPage(1); setAdding(false); setEditing(null); setToDelete(null); setForGood(null) })

    const confirmDelete = async () => {
        if (!toDelete) return
        try {
            // Archived if that's what was confirmed, though its last task or record went meanwhile.
            const res = await fetch(`/api/clients?id=${encodeURIComponent(toDelete.id)}${archivesInstead(toDelete) ? '&archive=1' : ''}`, { method: 'DELETE' })
            const body = await res.json().catch(() => ({}))
            if (!res.ok) {
                showToast(body.error || t('error_generic'), 'error')
                return
            }
            // Archived, as something came to hold it, though it was asked to be deleted: said so, with what holds it.
            showToast(t(deletedToastKey(toDelete, body?.data)), 'success')
            void mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setToDelete(null)
        }
    }

    // An archived client deleted for good, its tax position going with it.
    const confirmForGood = async () => {
        if (!forGood) return
        try {
            const res = await fetch(`/api/clients?id=${encodeURIComponent(forGood.id)}&force=1`, { method: 'DELETE' })
            const body = await res.json().catch(() => ({}))
            if (!res.ok) {
                // Refused where a task or record came to hold it, or it was restored, meanwhile:
                // said in the reader's language, and the list is read again.
                const refused = typeof body.code === 'string' ? FOR_GOOD_REFUSALS[body.code] : undefined
                showToast(refused ? t(refused) : body.error || t('error_generic'), 'error')
                void mutate()
                return
            }
            showToast(t('clients_deleted_for_good_done'), 'success')
            void mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setForGood(null)
        }
    }
    // What goes with it is said before it goes: its tax position, with how many claims are open for
    // whoever may see those, and its people who can sign in, with how many for whoever may manage them.
    const forGoodQuestion = !forGood ? '' : deleteForGoodQuestion({ ...forGood, name: clientName(forGood, locale) }, t, locale)

    const restore = async (c: Client) => {
        try {
            const res = await fetch('/api/clients', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, restore: true }) })
            const body = await res.json().catch(() => ({}))
            if (!res.ok) {
                showToast(body.error || t('error_generic'), 'error')
                return
            }
            showToast(t('clients_restored_done'), 'success')
            void mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        }
    }

    // Its responsible accountant first, then the others who work on it (CLIENTS_PLAN.md §9.2).
    const teamOf = (c: Client) => [...(c.accountant ? [c.accountant] : []), ...(c.staff ?? [])].map(person => personName(person, locale))
    const people = (c: Client) => teamOf(c).length
        ? <Person names={teamOf(c)} moreLabel={n => `+${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}`} />
        : <span className="ui-item-detail">{t('client_accountant_no_one')}</span>
    // Its own page holds its records (CLIENTS_PLAN.md §0.2). Its name in the page's language, or the one it has.
    const name = (c: Client) => <Link href={`/dashboard/clients/${c.id}`} prefetch={false} className="ui-item-link"><bdi>{clientName(c, locale)}</bdi></Link>
    // What each client listed as missing a language is missing, its own name's or its owner's (DESIGN.md §5.3).
    const missing = (c: Client) => (
        <span className="ui-badge-row">
            {clientMissing(c).map(language => <StatusBadge key={language} tone="neutral">{t(language === 'ar' ? 'name_missing_ar_badge' : 'name_missing_en_badge')}</StatusBadge>)}
        </span>
    )
    // Whose file is due (CLIENT_PORTAL_PLAN.md §4.3, PR 321): the server counts the days, to today where the client's
    // company is. The badge is the one on the client's Tax position; here nothing around it says what wasn't
    // updated, so it names the tax position to screen readers.
    const old = (c: Client) => c.taxDaysOld !== undefined && (
        <StatusBadge tone="waiting">
            <span className="ui-visually-hidden">{t('tax_position')}: </span>
            {t('tax_not_updated').replace('{days}', countOf(t, locale, c.taxDaysOld, 'days'))}
        </StatusBadge>
    )
    const phone = (c: Client) => <a href={`tel:${c.mobileNumber.replace(/[^0-9+]/g, '')}`} className="ui-item-link"><bdi>{c.mobileNumber}</bdi></a>
    const place = (c: Client) => c.locationLink
        ? <a href={c.locationLink} target="_blank" rel="noopener noreferrer" className="ui-item-link"><bdi>{c.locationName}</bdi><span className="ui-visually-hidden"> {t('ui_opens_new_tab')}</span></a>
        : <bdi>{c.locationName}</bdi>
    const menu = (c: Client): MenuItem[] => [
        // Its tasks, on the Tasks page filtered to it (CLIENTS_PLAN.md §3.6).
        { key: 'tasks', label: t('clients_view_tasks'), icon: CheckSquareIcon, href: `/dashboard/tasks?clientId=${encodeURIComponent(c.id)}` },
        ...(c.archivedAt ? (!mayDelete ? [] : [
            { key: 'restore', label: t('clients_restore'), icon: ArrowCounterClockwiseIcon, onSelect: () => { void restore(c) } },
            // Deleted for good from the archive, where no task or record holds it (CLIENT_PORTAL_PLAN.md §3.6).
            ...(c.inUse ? [] : [{ key: 'delete-for-good', label: t('clients_delete_for_good'), icon: TrashIcon, danger: true, onSelect: () => setForGood(c) }]),
        ]) : [
            ...(mayEdit ? [{ key: 'edit', label: t('edit'), icon: PencilSimpleIcon, onSelect: () => setEditing(c) }] : []),
            // One with tasks, records, a tax position or people who can sign in is archived instead, kept with them (§4.3).
            ...(!mayDelete ? [] : [archivesInstead(c)
                ? { key: 'archive', label: t('clients_archive'), icon: ArchiveIcon, onSelect: () => setToDelete(c) }
                : { key: 'delete', label: t('delete'), icon: TrashIcon, danger: true, onSelect: () => setToDelete(c) }]),
        ]),
    ]
    const actions = (c: Client) => (
        <span className="ui-row-actions">
            <RowMenu label={t('ui_more_actions_for').replace('{name}', clientName(c, locale))} tooltip={t('ui_more_actions')} items={menu(c)} />
        </span>
    )

    const columns: Column<Client>[] = [
        { key: 'client', header: t('clients_col_client'), cell: c => <ItemTitle title={<>{name(c)}{old(c)}</>} detail={<bdi>{ownerName(c, locale)}</bdi>} detailIcon={UserIcon} /> },
        ...(names === 'missing' ? [{ key: 'missing', header: t('names_missing_column'), cell: missing }] : []),
        ...(everyCompany ? [{ key: 'company', header: t('clients_col_company'), cell: (c: Client) => <bdi>{c.company && companyNameIn(locale, c.company)}</bdi> }] : []),
        { key: 'team', header: t('clients_col_team'), cell: people },
        { key: 'phone', header: t('clients_col_phone'), cell: phone },
        { key: 'location', header: t('clients_col_location'), cell: place },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: actions },
    ]

    const addLabel = say('clients_add', 'إضافة {name}', 'Add {name}')
    const empty = failed
        ? <EmptyState icon={WarningCircleIcon} title={t('clients_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
        : search || names || team
            ? <EmptyState icon={StorefrontIcon} title={t('clients_none_found')} action={<Button variant="quiet" onClick={() => { clearSearch(); setNames(''); setTeam(''); setPage(1) }}>{t('ui_reset_filters')}</Button>} />
            : archived
                ? <EmptyState icon={ArchiveIcon} title={t('clients_none_archived')} action={<Button variant="quiet" onClick={() => { setArchived(false); setPage(1) }}>{t('ui_reset_filters')}</Button>} />
                : <EmptyState icon={StorefrontIcon} title={t('clients_none')} action={mayAdd ? <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{addLabel}</Button> : undefined} />

    // Once the session is known: before it loads nobody holds anything. Not
    // "didn't load", which Try again would never fix.
    if (session?.user && !sees) return <AccessDenied />

    return (
        <Page>
            <PageHeader
                title={clientsName}
                subtitle={t('clients_subtitle')}
                action={mayAdd && <Button variant="primary" icon={PlusIcon} onClick={() => setAdding(true)}>{addLabel}</Button>}
            />

            {/* How many names have only one language, above the filter bar (DESIGN.md §5.3, PR 407). */}
            {missingNames > 0 && <ListNote icon={TranslateIcon} title={countOf(t, locale, missingNames, 'one_language')}>{t('names_missing_note_body')}</ListNote>}

            <FilterBar
                search={<Field label={t('clients_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('clients_search')} value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} />}</Field>}
                activeCount={(archived ? 1 : 0) + (names ? 1 : 0) + (team ? 1 : 0)}
                onReset={query || archived || names || team ? () => { clearSearch(); setArchived(false); setNames(''); setTeam(''); setPage(1) } : undefined}
            >
                <Field label={t('clients_status')} hideLabel>{p => (
                    <Select {...p} icon={CircleDashedIcon} value={archived ? 'archived' : ''} onChange={e => { setArchived(e.target.value === 'archived'); setPage(1) }}
                        options={[{ value: '', label: t('clients_in_use') }, { value: 'archived', label: t('clients_archived_status') }]} />
                )}</Field>
                {seesAll && (
                    <Field label={t('clients_col_team')} hideLabel>{p => (
                        <Select {...p} icon={UserIcon} value={team} onChange={e => { setTeam(e.target.value as '' | 'none'); setPage(1) }} options={[
                            { value: '', label: t('clients_team_all') },
                            { value: 'none', label: t('clients_team_none') },
                        ]} />
                    )}</Field>
                )}
                {editsNames && (
                    <Field label={t('names_filter_label')} hideLabel>{p => (
                        <Select {...p} icon={TranslateIcon} value={names} onChange={e => { setNames(e.target.value as '' | 'missing'); setPage(1) }} options={[
                            { value: '', label: t('names_filter_all') },
                            { value: 'missing', label: t('names_filter_missing') },
                        ]} />
                    )}</Field>
                )}
            </FilterBar>

            {/* Loading, too, until the session says who's looking: before it, nobody
                holds anything and nothing is asked for, which isn't "none". */}
            {!session?.user || (isLoading && !result)
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('clients_loading')} /></div>
                : (
                    <DataList
                        caption={clientsName}
                        columns={columns}
                        rows={failed ? [] : clients}
                        rowKey={c => c.id}
                        card={c => (
                            <ListCard
                                title={name(c)}
                                status={old(c) || undefined}
                                details={[
                                    { icon: UserIcon, text: <bdi>{ownerName(c, locale)}</bdi> },
                                    { icon: UsersIcon, text: <span>{t('clients_col_team')}: <bdi>{teamOf(c).join(locale === 'ar' ? '، ' : ', ') || t('client_accountant_no_one')}</bdi></span> },
                                    { icon: PhoneIcon, text: phone(c) },
                                    { icon: MapPinIcon, text: place(c) },
                                    ...(everyCompany && c.company ? [{ icon: BuildingsIcon, text: <bdi>{companyNameIn(locale, c.company)}</bdi> }] : []),
                                    ...(names === 'missing' ? [{ icon: TranslateIcon, text: missing(c) }] : []),
                                ]}
                                foot={<><span />{actions(c)}</>}
                            />
                        )}
                        footer={<Pager page={page} pageCount={pageCount} onPage={setPage} summary={countOf(t, locale, matching.length, 'clients')} />}
                        empty={empty}
                    />
                )}

            {adding && (
                <ClientForm
                    title={addLabel}
                    // With no company picked, a Super Admin says which it's for.
                    pickCompany={everyCompany}
                    companyId={superAdmin ? selectedCompanyId ?? undefined : undefined}
                    onClose={() => setAdding(false)}
                    onSaved={() => {
                        setAdding(false)
                        void mutate()
                        showToast(say('clients_added', 'تمت إضافة {name}', '{name} added'), 'success')
                    }}
                />
            )}
            {editing && (
                <ClientForm
                    title={say('clients_edit', 'تعديل {name}', 'Edit {name}')}
                    client={editing}
                    companyId={superAdmin ? editing.companyId : undefined}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null)
                        void mutate()
                        showToast(say('clients_updated', 'تم تحديث {name}', '{name} updated'), 'success')
                    }}
                />
            )}
            {/* Deleting can't be undone, so it's in the danger colour; archiving can be, and isn't. */}
            <ConfirmDialog
                open={!!toDelete}
                title={toDelete && archivesInstead(toDelete) ? t('clients_archive') : say('clients_delete', 'حذف {name}', 'Delete {name}')}
                body={toDelete ? t(deleteQuestionKey(toDelete)).replace('{name}', () => clientName(toDelete, locale)) : ''}
                confirmLabel={toDelete && archivesInstead(toDelete) ? t('clients_archive') : t('delete')}
                danger={!(toDelete && archivesInstead(toDelete))}
                onConfirm={confirmDelete}
                onCancel={() => setToDelete(null)}
            />
            {/* Deleted for good, from the archive: it says what goes with it, and that it can't be undone (CLIENT_PORTAL_PLAN.md §3.6). */}
            <ConfirmDialog
                open={!!forGood}
                title={t('clients_delete_for_good')}
                body={forGoodQuestion}
                confirmLabel={t('clients_delete_for_good')}
                danger
                onConfirm={confirmForGood}
                onCancel={() => setForGood(null)}
            />
        </Page>
    )
}

/**
 * Adding a client, or editing one: a dialog with its details and its HQ
 * (CLIENTS_PLAN.md §2.4), mounted afresh each time it opens. An edit leaves
 * the HQ as it is unless it's changed here, so a client whose HQ has no pin
 * yet can still have its phone number corrected.
 */
function ClientForm({ title, client, pickCompany = false, companyId, onClose, onSaved }: {
    title: string
    /** The client edited; none to add one. */
    client?: Client
    /** Ask which company it's for: a Super Admin who hasn't picked one. */
    pickCompany?: boolean
    /** The company a Super Admin has picked, which it's added to, or the edited client's: whose spellings are suggested. */
    companyId?: string
    onClose: () => void
    onSaved: () => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { can } = useCan()
    const formId = useId()
    const formRef = useRef<HTMLFormElement>(null)
    // Its names as they're kept: one saved before in Arabic only is its Arabic, its English to come (PR 406).
    const [form, setForm] = useState<ClientFormState>(client
        ? { name: savedName(client.name, client.nameAr), owner: savedName(client.ownerName, client.ownerNameAr), mobileNumber: client.mobileNumber, taxNumber: client.taxNumber ?? '' }
        : emptyForm)
    // Which name was saved in one language only, said at the top until it's saved in both (DESIGN.md §5.3).
    const [note] = useState(() => (client ? missingNote(client) : null))
    const [nameErrors, setNameErrors] = useState<Partial<Record<ClientNameField, TranslationKey>>>({})
    // What's wrong with its tax number, said under it.
    const [taxError, setTaxError] = useState<string>()
    const said = (field: ClientNameField) => { const key = nameErrors[field]; return key && clientMistakeText(t, locale, field, key) }
    const [opened] = useState<PlaceDraft>(() => (client ? hqDraft(client) : emptyPlace))
    const [hq, setHq] = useState<PlaceDraft>(opened)
    // Changing the HQ it has is changing a location (LocationService.saveHq).
    const hqLocked = !!client?.locations?.[0] && !can('locations.edit')
    const [hqErrors, setHqErrors] = useState<PlaceErrors>({})
    const [tried, setTried] = useState(false)
    const [chosenCompany, setChosenCompany] = useState('')
    const [saving, setSaving] = useState(false)
    const { data: companiesBody } = useSWR(pickCompany ? '/api/companies?limit=1000' : null, fetcher)
    const companies: { id: string, name: string, nameAr?: string | null }[] = (() => {
        const raw = companiesBody?.data?.data || companiesBody?.data || companiesBody
        return Array.isArray(raw) ? raw : []
    })()
    const ready = readyToSave(form) && (!pickCompany || !!chosenCompany)

    const save = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!ready || saving) return
        // A new client's HQ, or one changed here.
        const sendsHq = !client || !sameDraft(hq, opened)
        const { place, errors } = sendsHq ? readPlace(hq) : { place: null, errors: {} }
        setHqErrors(errors)
        setTried(true)
        // Each name in both languages, a new client's and an edited one's, as its note says (PR 406).
        const wrong = clientNameErrors(form)
        setNameErrors(wrong)
        const badTax = !!form.taxNumber.trim() && taxNumberKey(form.taxNumber) === null
        setTaxError(badTax ? t('client_tax_number_wrong') : undefined)
        if ((sendsHq && !place) || Object.keys(wrong).length > 0 || badTax) {
            // To the first field that needs fixing, once it's marked.
            requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
            return
        }
        setSaving(true)
        try {
            const details = {
                name: form.name.en, nameAr: form.name.ar, ownerName: form.owner.en, ownerNameAr: form.owner.ar,
                // Its HQ's name and pin, never a radius: one it has is kept (§7.22).
                mobileNumber: form.mobileNumber, taxNumber: form.taxNumber, ...(place ? { hq: { name: place.name, latitude: place.latitude, longitude: place.longitude } } : {}),
            }
            const res = await fetch('/api/clients', {
                method: client ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(client
                    ? { id: client.id, ...details }
                    : { ...details, ...(pickCompany ? { companyId: chosenCompany } : companyId ? { companyId } : {}) }),
            })
            if (!res.ok) {
                const body = await res.json().catch(() => ({}))
                // A name it refused is said under its field (PR 406); anything else, above.
                const refused = clientRefusedField(body)
                if (refused) {
                    setNameErrors({ [refused.field]: refused.key })
                    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
                    return
                }
                // Another client's tax number: which one's, under the field, where it's one they see.
                if (body.code === 'CLIENT_TAX_NUMBER_TAKEN') {
                    setTaxError(body.client ? t('client_tax_number_taken').replace('{client}', clientName(body.client, locale)) : t('client_tax_number_taken_other'))
                    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
                    return
                }
                showToast(body.error || t('error_generic'), 'error')
                return
            }
            onSaved()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setSaving(false)
        }
    }

    const setPhone = (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, mobileNumber: e.target.value }))
    const setTaxNumber = (e: React.ChangeEvent<HTMLInputElement>) => { setForm(f => ({ ...f, taxNumber: e.target.value })); setTaxError(undefined) }
    /** A name changed: the mistakes said under the fields it changed go. */
    const setName = (which: 'name' | 'owner', field: 'name' | 'ownerName') => (next: ClientNames['name']) => {
        const before = form[which]
        setForm(f => ({ ...f, [which]: next }))
        setNameErrors(errors => ({
            ...errors,
            ...(next.en !== before.en ? { [field]: undefined } : {}),
            ...(next.ar !== before.ar ? { [`${field}Ar`]: undefined } : {}),
        }))
    }
    // The Super Admin's company, whose spellings come first; anyone else's own is the server's to know.
    const spellingsOf = pickCompany ? chosenCompany || null : companyId ?? null

    return (
        <Dialog
            open
            onClose={() => { if (!saving) onClose() }}
            title={title}
            actions={<>
                <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
                <Button type="submit" form={formId} variant="primary" busy={saving} disabled={!ready}>{client ? t('save') : t('create')}</Button>
            </>}
        >
            <form ref={formRef} id={formId} onSubmit={save} className="ui-dialog-body" noValidate>
                {note && <FormNote>{t(note)}</FormNote>}
                {pickCompany && (
                    <Field label={t('select_company')}>{p => (
                        <Select {...p} icon={BuildingsIcon} value={chosenCompany} onChange={e => setChosenCompany(e.target.value)} disabled={saving}
                            options={[{ value: '', label: t('select_company') }, ...companyOptions(companies, locale)]} />
                    )}</Field>
                )}
                {/* Each name in English and in Arabic, each field in its own direction (DESIGN.md
                    §5.3, §7; PR 406): the client's a business's, with its business words, and its
                    owner's a person's. None is filled in by the browser: it would offer the person's
                    own name and phone, not the client's. */}
                <NameFields label={t('client_name')} name="name" kind="business" max={CLIENT_NAME_MAX} disabled={saving}
                    companyId={spellingsOf}
                    value={form.name} onChange={setName('name', 'name')}
                    errors={{ en: said('name'), ar: said('nameAr') }} />
                <NameFields label={t('client_owner_name')} name="ownerName" max={OWNER_NAME_MAX} disabled={saving}
                    companyId={spellingsOf}
                    value={form.owner} onChange={setName('owner', 'ownerName')}
                    errors={{ en: said('ownerName'), ar: said('ownerNameAr') }} />
                {/* A phone number reads left to right in either language (DESIGN.md §3.3). */}
                <Field label={t('client_mobile_number')}>{p => <TextInput {...p} name="mobileNumber" type="tel" autoComplete="off" dir="ltr" value={form.mobileNumber} onChange={setPhone} disabled={saving} />}</Field>
                <Field label={t('client_tax_number')} hint={t('client_tax_number_hint')} error={taxError}>{p => <TextInput {...p} name="taxNumber" inputMode="numeric" maxLength={TAX_NUMBER_MAX} autoComplete="off" dir="ltr" value={form.taxNumber} onChange={setTaxNumber} disabled={saving} />}</Field>
                <PlaceFields
                    draft={hq}
                    onChange={d => { setHq(d); if (tried) setHqErrors(readPlace(d).errors) }}
                    errors={hqErrors}
                    nameLabel={t('client_hq')}
                    nameHint={hqLocked ? t('client_hq_locked') : t('client_hq_hint')}
                    disabled={saving}
                    locked={hqLocked}
                    withRadius={false}
                />
            </form>
        </Dialog>
    )
}
