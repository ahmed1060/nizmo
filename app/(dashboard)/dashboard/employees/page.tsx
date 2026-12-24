'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import {
    ArrowCounterClockwiseIcon, ClockCounterClockwiseIcon, EnvelopeSimpleIcon, IdentificationBadgeIcon, MinusCircleIcon,
    LockIcon, PauseCircleIcon, PencilSimpleIcon, PlayCircleIcon, PlusCircleIcon, ShieldIcon, SortAscendingIcon, TrashIcon,
    UserPlusIcon, UsersIcon, UsersThreeIcon, CircleHalfIcon, HourglassIcon, WarningCircleIcon, TranslateIcon,
} from '@phosphor-icons/react/ssr'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import AccessDenied from '@/components/AccessDenied'
import { SignInLock } from '@/components/SignInLock'
import { SuspensionPayDialog } from '@/components/profile/SuspensionPayDialog'
import {
    Avatar, Button, ButtonLink, ConfirmDialog, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, ListNote, Page, PageHeader, Pager, pageInRange,
    RowMenu, SearchInput, SearchSelect, Select, SelectionBar, StatusBadge, type Column, type MenuItem,
} from '@/components/ui'
import { useModules } from '@/lib/useModules'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { useCan, useViewer } from '@/lib/useCan'
import { useFeatures } from '@/lib/features/useFeatures'
import { countOf } from '@/lib/plural'
import { STATUS_TONE, STATUS_WORD } from '@/lib/person-status'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCompanyChange } from '@/lib/useCompanyChange'
import { useAddressPage, useAddressSearch, useAddressState } from '@/components/filters/useAddressState'
import PeriodPicker from '@/components/appraisal/PeriodPicker'
import type { AppraisalScore } from '@/lib/appraisal'
import { isPeriod, OPENING_PERIOD, withPeriod } from '@/lib/appraisal-period'
import type { TranslationKey } from '@/lib/translations'
import { employeesListUrl, type EmployeesQuery } from './list-query'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { useLiveOnline } from '@/components/LiveUpdates'
import { onlineTopics } from '@/lib/live-updates'
import { forPerson, historyParts } from '@/lib/history-parts'
import { missingLanguages, personName, type PersonNames } from '@/lib/names'
import { askedSuspension, type SuspensionAnswer, type SuspensionQuestion } from '@/lib/suspension-pay'

interface Employee {
    id: string
    firstName: string
    lastName: string
    // Each name in Arabic too, for the page's language (PR 405).
    firstNameAr?: string | null
    lastNameAr?: string | null
    email: string
    role: string
    status: string
    totalDifficultyPoints?: number
    performance?: AppraisalScore
    /** Their place by performance in the period, with enough rated in it, where the list is by performance. */
    place?: number
    username?: string
    teamLeaderId?: string | null
    // Just the name. The API selects these three fields rather than the
    // relation, so a colleague's whole row does not ride along in a list that
    // only prints a name.
    teamLeader?: { id: string; firstName: string; lastName: string; firstNameAr?: string | null; lastNameAr?: string | null } | null
    // Its id: a Super Admin with no company in view hears who comes and goes
    // in each company on the page (part 6b).
    company?: { id: string; name: string } | null
    // When they can sign in again, if they're locked out now; only for whoever may unlock (lib/sign-in-lock.ts).
    signInLockedUntil?: string | null
    ownPasswordPausedUntil?: string | null
}

type Leader = { id: string; firstName: string; lastName: string; firstNameAr?: string | null; lastNameAr?: string | null }

/** The sort picked, as one choice: the field and its direction together. */
const SORTS = {
    name_asc: { sort: 'name', order: 'asc', label: 'sort_name_asc' },
    name_desc: { sort: 'name', order: 'desc', label: 'sort_name_desc' },
    performance_desc: { sort: 'performance', order: 'desc', label: 'appraisal_sort' },
    points_desc: { sort: 'points', order: 'desc', label: 'sort_points_desc' },
    points_asc: { sort: 'points', order: 'asc', label: 'sort_points_asc' },
    role_asc: { sort: 'role', order: 'asc', label: 'sort_role' },
} as const
type SortKey = keyof typeof SORTS


export default function EmployeesPage() {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const modules = useModules()
    // Who's looking, from the layout on the first paint, so the list is
    // asked for at once. The session hook has nothing until a moment later,
    // and the list said there was nobody until then (PR 190).
    const viewer = useViewer()
    const userRole = viewer?.role || ''
    const isSuperAdmin = userRole === 'SUPER_ADMIN'
    const { can, companyWide, scope } = useCan()
    // A person's history, bonuses and deductions are HR's: offered only where
    // the company's package includes them, as their pages open only there.
    const features = useFeatures()
    const { selectedCompanyId } = useCompany()

    const canAssignTeams = can('employees.assign_team')
    // History, to who sees any of its tabs on someone else's: their salary,
    // day off, costs, debts or settlements (PR 370). It was "See salaries" only.
    const seesHistory = features.has('PAYROLL') && historyParts({ own: false, can, has: features.has }).tabs.length > 0
    // Each row's for that person: a grant held for a team reaches only the
    // people its holder leads, as the history's routes check (Codex on PR 370).
    const historyOf = (e: Employee) => seesHistory && historyParts({ own: false, can: forPerson({ can, scope }, { userId: e.id, teamLeaderId: e.teamLeaderId ?? null, companyId: viewer?.companyId ?? null }), has: features.has }).tabs.length > 0
    // The actions on each person, each offered with the permission its route
    // checks; the column of them is shown when any is.
    const canActOnPeople = can('employees.edit') || seesHistory
        || (features.has('SALARY_ADJUSTMENTS') && can('salary_adjustments.add'))
        || can('requests.reset_points') || can('employees.delete')
    const teamOnly = can('employees.view') && !companyWide('employees.view')
    // The names still missing a language, counted and listed for whoever may
    // edit people, who are asked for them (LATER_CHANGES_PLAN.md §3.1, step 5, PR 405).
    const editsNames = can('employees.edit')

    // Kept in the address, so coming back to the list finds it as it was left; the search once typing pauses.
    const [page, setPage] = useAddressPage()
    const limit = 10
    const { query, setQuery, search, clearSearch } = useAddressSearch('search', setPage)
    const [status, setStatus] = useAddressState<string>('status', '')
    const [role, setRole] = useAddressState<string>('role', '')
    const [team, setTeam] = useAddressState<string>('team', '')
    const [names, setNames] = useAddressState<'' | 'missing'>('names', '', raw => raw === 'missing')
    // None picked, it's the order the list opens in, which the server says (§7.72). Opened from Home's top
    // performers with ?sort=performance_desc (§7.38): that order first.
    const [sortKey, setSortKey] = useAddressState<SortKey | ''>('sort', '', raw => raw in SORTS)
    // The period performance is over, as Home's and a person's page have it.
    const [period, setPeriod] = useAddressState<string>('period', OPENING_PERIOD, isPeriod)

    // Bulk team assignment. A Set rather than an array because the only two
    // operations are "is this one picked" and "toggle it".
    const [picked, setPicked] = useState<Set<string>>(new Set())
    const [bulkLeaderId, setBulkLeaderId] = useState('')
    const [bulkSaving, setBulkSaving] = useState(false)
    const [teamLeaders, setTeamLeaders] = useState<Leader[]>([])
    // Whose suspension is being lifted, and what's asked about its days (§7.69).
    const [lifting, setLifting] = useState<{ emp: Employee; asked: SuspensionQuestion } | null>(null)
    const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; name: string } | null>(null)
    // Resetting points can't be undone, so it asks first, as Delete does.
    const [resetConfirm, setResetConfirm] = useState<{ id: string; name: string } | null>(null)
    const [resettingPoints, setResettingPoints] = useState<string | null>(null)

    const sort = sortKey ? SORTS[sortKey] : { sort: 'default', order: 'asc' } as const
    const listQuery: EmployeesQuery | null = viewer ? {
        page, limit,
        companyId: selectedCompanyId,
        teamOnly,
        viewerId: viewer.id,
        search, status, role,
        teamLeaderId: team,
        sort: sort.sort, order: sort.order,
        names: names || undefined,
        countNames: editsNames,
        lang: locale,
        // Owners are on a list of their own (LATER_CHANGES_PLAN.md §7.3, step 3c, PR 429).
        owners: 'leave',
        appraisal: true,
        period,
    } : null
    // Only this company's rows, while the next page or filter loads. If they
    // didn't load, the list says so rather than that there's nobody.
    const listUrl = listQuery ? employeesListUrl(listQuery) : null
    const { data: scoped, error, isValidating, mutate } = useSWR(scopedKey(listUrl, selectedCompanyId), scopedFetcher, { keepPreviousData: true })
    const result = forScope(scoped, selectedCompanyId)
    const failed = loadFailed(scoped, error, listUrl)
    const employees: Employee[] = failed ? [] : result?.data?.data || []
    const appraisalEnabled = result?.data?.appraisalEnabled === true
    const appraisalVisible = result?.data?.appraisalVisible === true
    const sortChoices = (Object.keys(SORTS) as SortKey[]).filter(k => {
        if (k === 'performance_desc') return appraisalVisible
        if (k === 'points_desc' || k === 'points_asc') return !appraisalEnabled
        return true
    })
    // By performance for whoever sees it, by name for the rest: the order the list opens in, which isn't a filter.
    const openingSort: SortKey = appraisalVisible ? 'performance_desc' : 'name_asc'
    const sortShown = sortKey && sortChoices.includes(sortKey) ? sortKey : openingSort
    const totalPages: number = result?.data?.totalPages || 0
    const total: number = result?.data?.total || 0
    const missingNames: number = failed ? 0 : result?.data?.missingNames ?? 0
    // The badge as people come and go, in place, untinted (REALTIME_PLAN.md
    // part 6b, DESIGN.md §8): what's typed, the filters and the page stay.
    // Only for whoever may see the list: the channel lets nobody else in.
    useLiveOnline(viewer && can('employees.view') ? onlineTopics(viewer, selectedCompanyId, employees.map(e => e.company?.id)) : [], () => { void mutate() }, result?.data?.onlineRunsOutInMs)

    // Another company: its first page, without a team or picks from the last
    // one. Fewer pages, as when the last person on the last page is deleted:
    // the last page there is now. An empty page shows no pager to leave it by.
    useCompanyChange(selectedCompanyId, () => { setPage(1); setTeam(''); setPicked(new Set()) })
    useAdjustOnChange([totalPages], () => setPage(p => pageInRange(p, totalPages)))

    useEffect(() => {
        if (!canAssignTeams) return
        fetchRetrying('/api/users?role=TEAM_LEADER&limit=1000')
            .then(r => r.json())
            .then(d => setTeamLeaders(d.data?.data || []))
            .catch(() => { /* the picker simply stays empty */ })
    }, [canAssignTeams])

    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    // In the page's language, or the one it has (PR 405).
    const nameOf = (e: PersonNames) => personName(e, locale)
    const roleWord = (r: string) => t(`role_${r.toLowerCase()}` as TranslationKey) || r
    const filtersOn = [status, role, team, names].filter(Boolean).length + (sortShown === openingSort ? 0 : 1)

    const resetFilters = () => {
        clearSearch(); setStatus(''); setRole(''); setTeam(''); setNames(''); setSortKey(''); setPage(1)
    }
    const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1) }

    const togglePicked = (id: string) => {
        setPicked(prev => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const applyBulkTeam = async () => {
        setBulkSaving(true)
        try {
            const res = await fetch('/api/users/team', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                // Empty option means unassign, so it goes as null — the same
                // three states the single-employee form and the server use.
                body: JSON.stringify({ userIds: [...picked], teamLeaderId: bulkLeaderId || null }),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok) {
                showToast(body?.error || t('error_generic'), 'error')
                return
            }
            showToast(t('bulk_assign_done').replace('{count}', num(body?.data?.updated ?? picked.size)), 'success')
            setPicked(new Set())
            setBulkLeaderId('')
            mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setBulkSaving(false)
        }
    }

    const confirmDelete = async () => {
        if (!deleteConfirm) return
        try {
            const res = await fetch(`/api/users?id=${deleteConfirm.id}`, { method: 'DELETE' })
            if (res.ok) {
                showToast(t('employee_deleted'), 'success')
                mutate()
            } else {
                const data = await res.json().catch(() => null)
                showToast(data?.error || t('error_generic'), 'error')
            }
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setDeleteConfirm(null)
        }
    }

    const resetPoints = async (id: string) => {
        setResettingPoints(id)
        try {
            const res = await fetch(`/api/users/${id}/reset-points`, { method: 'POST' })
            if (res.ok) {
                mutate()
                showToast(t('points_reset_success'), 'success')
            } else {
                const data = await res.json().catch(() => null)
                showToast(data?.error || t('points_reset_failed'), 'error')
            }
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setResettingPoints(null)
            setResetConfirm(null)
        }
    }

    // The Super Admin suspends and reactivates from here. An ended contract
    // is not switched back on from a list: it is reinstated from the profile
    // screen, deliberately, and that records why.
    // Reactivating asks whether the days come out of their pay, where the
    // server says there are any (LATER_CHANGES_PLAN.md §7.69), and hands back
    // what's wrong with an answer, for the dialog to say.
    const setSuspended = async (emp: Employee, suspend: boolean, suspensionPay?: SuspensionAnswer): Promise<string | null> => {
        try {
            const res = await fetch('/api/users', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: emp.id, status: suspend ? 'SUSPENDED' : 'ACTIVE', suspensionPay }),
            })
            const refused = res.ok ? null : await res.json().catch(() => null)
            const asked = askedSuspension(refused)
            if (asked) {
                setLifting({ emp, asked })
                return suspensionPay ? t('suspension_pay_changed') : null
            }
            // Lifted by somebody else meanwhile: said, and the list shows it.
            const over = refused?.code === 'SUSPENSION_OVER'
            if (res.ok || over) mutate()
            if (!res.ok) showToast(over ? refused.error : t('error_generic'), 'error')
        } catch {
            showToast(t('error_generic'), 'error')
        }
        setLifting(null)
        return null
    }

    // Once it's known who's looking: before that nobody holds anything, and
    // this would flash "access denied" at everyone on the way in.
    if (viewer && !can('employees.view')) return <AccessDenied />

    const canEdit = (e: Employee) => can('employees.edit') && (e.role !== 'ADMIN' || isSuperAdmin)
    const menuItems = (e: Employee): MenuItem[] => {
        const items: MenuItem[] = []
        const notAdmin = e.role !== 'ADMIN'
        if (historyOf(e) && notAdmin) items.push({ key: 'history', label: t('history'), icon: ClockCounterClockwiseIcon, href: `/dashboard/employees/${e.id}/history` })
        if (features.has('SALARY_ADJUSTMENTS') && can('salary_adjustments.add') && notAdmin) {
            items.push({ key: 'bonus', label: t('add_bonus'), icon: PlusCircleIcon, href: `/dashboard/employees/${e.id}/bonus` })
            items.push({ key: 'deduction', label: t('add_deduction'), icon: MinusCircleIcon, href: `/dashboard/employees/${e.id}/deduction` })
        }
        if (can('requests.reset_points') && notAdmin) {
            items.push({ key: 'reset', label: resettingPoints === e.id ? t('resetting') : t('reset_points'), icon: ArrowCounterClockwiseIcon, disabled: resettingPoints === e.id, onSelect: () => setResetConfirm({ id: e.id, name: nameOf(e) }) })
        }
        if (isSuperAdmin && e.status !== 'ARCHIVED') {
            items.push(e.status === 'SUSPENDED'
                ? { key: 'activate', label: t('reactivate_employee'), icon: PlayCircleIcon, onSelect: () => setSuspended(e, false) }
                : { key: 'suspend', label: t('suspend_employee'), icon: PauseCircleIcon, onSelect: () => setSuspended(e, true) })
        }
        if (can('employees.delete') && e.role !== 'SUPER_ADMIN') {
            items.push({ key: 'delete', label: t('delete_employee'), icon: TrashIcon, danger: true, onSelect: () => setDeleteConfirm({ id: e.id, name: nameOf(e) }) })
        }
        return items
    }

    // Their page opens on the period the list is over.
    const profileOf = (href: string) => appraisalVisible ? withPeriod(href, period) : href
    const actions = (e: Employee) => {
        const items = menuItems(e)
        return (
            <span className="ui-row-actions">
                {canEdit(e) && <ButtonLink href={profileOf(`/dashboard/employees/${e.id}`)} size="sm" icon={PencilSimpleIcon} prefetch={false}>{t('edit')}</ButtonLink>}
                {items.length > 0 && <RowMenu label={t('ui_more_actions_for').replace('{name}', nameOf(e))} tooltip={t('ui_more_actions')} items={items} />}
            </span>
        )
    }

    // Only employees have a team, so only employees can be picked: a
    // checkbox on a leader would promise something the server refuses.
    const checkbox = (e: Employee) => canAssignTeams && e.role === 'EMPLOYEE'
        ? (
            <label className="ui-check-target">
                <input type="checkbox" className="ui-check" checked={picked.has(e.id)} onChange={() => togglePicked(e.id)} aria-label={t('ui_select_row').replace('{name}', nameOf(e))} />
            </label>
        )
        : null

    const link = (e: Employee) => <Link href={profileOf(`/dashboard/employees/${e.id}?mode=view`)} prefetch={false} className="ui-item-link">{nameOf(e)}</Link>
    const name = (e: Employee) => e.place ? (
        <span className="ui-appraisal-ranked">
            <span className="ui-appraisal-rank" aria-label={t('appraisal_rank').replace('{rank}', num(e.place))}>{num(e.place)}</span>
            {link(e)}
        </span>
    ) : link(e)
    // Unassigned is shown rather than left blank: it is a state an Admin has
    // to clear, and a gap reads as "not loaded" instead of "nobody".
    const teamOf = (e: Employee) => e.role !== 'EMPLOYEE'
        ? null
        : e.teamLeader ? nameOf(e.teamLeader) : <StatusBadge tone="waiting">{t('team_unassigned')}</StatusBadge>
    const points = (e: Employee) => e.role === 'ADMIN' ? null : <span className="ui-chip">{countOf(t, locale, e.totalDifficultyPoints || 0, 'pts')}</span>
    const performance = (e: Employee) => {
        const score = e.performance
        if (!appraisalVisible || !score) return null
        if (score.percent === null) return <span className="ui-hint">{t('appraisal_empty')}</span>
        const percent = (score.percent / 100).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { style: 'percent' })
        return <span className="ui-appraisal-score">
            <strong>{percent}</strong>
            <meter value={score.percent} min={0} max={100} aria-label={t('appraisal_performance')} />
            <span className="ui-hint">{t('appraisal_count').replace('{count}', num(score.count))}</span>
        </span>
    }
    const resultCell = appraisalEnabled ? performance : points
    // What each name listed as missing a language is missing (DESIGN.md §5.3).
    const missing = (e: Employee) => (
        <span className="ui-badge-row">
            {missingLanguages([{ en: e.firstName, ar: e.firstNameAr }, { en: e.lastName, ar: e.lastNameAr }])
                .map(language => <StatusBadge key={language} tone="neutral">{t(language === 'ar' ? 'name_missing_ar_badge' : 'name_missing_en_badge')}</StatusBadge>)}
        </span>
    )
    const statusBadge = (e: Employee) => <StatusBadge tone={STATUS_TONE[e.status] ?? 'neutral'}>{STATUS_WORD[e.status] ? t(STATUS_WORD[e.status]) : e.status}</StatusBadge>
    // Locked out of signing in, with Unlock, under the status (decided 2026-11-03).
    const lock = (e: Employee) => <SignInLock personId={e.id} name={nameOf(e)} until={e.signInLockedUntil} paused={e.ownPasswordPausedUntil} onUnlocked={() => { void mutate() }} />

    const columns: Column<Employee>[] = [
        ...(canAssignTeams ? [{ key: 'pick', header: t('ui_select_column'), hideHeader: true, cell: checkbox }] : []),
        {
            key: 'name', header: t('name_label'), cell: e => (
                <div className="ui-person">
                    <Avatar name={nameOf(e)} />
                    <div><ItemTitle title={name(e)} detail={<bdi>{e.email}</bdi>} /></div>
                </div>
            ),
        },
        { key: 'role', header: t('role_label'), cell: e => roleWord(e.role) },
        ...(names === 'missing' ? [{ key: 'missing', header: t('names_missing_column'), cell: missing }] : []),
        { key: 'team', header: t('team_column'), cell: teamOf },
        ...(!appraisalEnabled || appraisalVisible ? [{ key: 'points', header: t(appraisalEnabled ? 'appraisal_performance' : 'points_label'), cell: resultCell }] : []),
        { key: 'status', header: t('status_label'), cell: e => <>{statusBadge(e)}{lock(e)}</> },
        ...(canActOnPeople ? [{ key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: actions }] : []),
    ]

    const statusOptions = [
        { value: '', label: t('all_statuses') },
        { value: 'ACTIVE', label: t('status_online') },
        { value: 'OFFLINE', label: t('status_offline') },
        ...(isSuperAdmin ? [{ value: 'SUSPENDED', label: t('status_suspended') }] : []),
    ]
    const roleOptions = [
        { value: '', label: t('all_roles') },
        ...(teamOnly ? [] : [{ value: 'ADMIN', label: t('role_admin') }]),
        { value: 'TEAM_LEADER', label: t('role_team_leader') },
        { value: 'EMPLOYEE', label: t('role_employee') },
    ]

    return (
        <Page>
            <PageHeader
                title={modules.label('employees')}
                subtitle={t('employees_subtitle')}
                action={can('employees.create') && <ButtonLink href="/dashboard/employees/new" variant="primary" icon={UserPlusIcon}>{t('add_employee')}</ButtonLink>}
            />

            {editsNames && missingNames > 0 && <ListNote icon={TranslateIcon} title={countOf(t, locale, missingNames, 'one_language')}>{t('names_missing_note_body')}</ListNote>}

            <FilterBar
                search={<Field label={t('employees_search')} hideLabel>{p => <SearchInput {...p} autoComplete="off" placeholder={t('employees_search')} value={query} onChange={e => setQuery(e.target.value)} />}</Field>}
                period={appraisalVisible && <PeriodPicker value={period} onChange={pick(setPeriod)} named />}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                <Field label={t('status_label')} hideLabel>{p => <Select {...p} icon={CircleHalfIcon} value={status} onChange={e => pick(setStatus)(e.target.value)} options={statusOptions} />}</Field>
                <Field label={t('role_label')} hideLabel>{p => <SearchSelect {...p} icon={ShieldIcon} value={role} onValueChange={pick(setRole)} options={roleOptions} />}</Field>
                {canAssignTeams && teamLeaders.length > 0 && (
                    <Field label={t('team_column')} hideLabel>{p => (
                        <SearchSelect {...p} icon={UsersThreeIcon} value={team} onValueChange={pick(setTeam)} options={[
                            { value: '', label: t('team_filter_all') },
                            { value: 'unassigned', label: t('team_unassigned') },
                            ...teamLeaders.map(l => ({ value: l.id, label: nameOf(l) })),
                        ]} />
                    )}</Field>
                )}
                {editsNames && (
                    <Field label={t('names_filter_label')} hideLabel>{p => (
                        <Select {...p} icon={TranslateIcon} value={names} onChange={e => pick(setNames)(e.target.value as '' | 'missing')} options={[
                            { value: '', label: t('names_filter_all') },
                            { value: 'missing', label: t('names_filter_missing') },
                        ]} />
                    )}</Field>
                )}
                <Field label={t('sort_by')} hideLabel>{p => (
                    <Select {...p} icon={SortAscendingIcon} value={sortShown} onChange={e => pick(setSortKey)(e.target.value as SortKey)}
                        options={sortChoices.map(k => ({ value: k, label: t(SORTS[k].label) }))} />
                )}</Field>
            </FilterBar>

            {canAssignTeams && picked.size > 0 && (
                <SelectionBar
                    count={t('bulk_selected').replace('{count}', num(picked.size))}
                    clear={<Button variant="quiet" onClick={() => setPicked(new Set())} disabled={bulkSaving}>{t('bulk_assign_clear')}</Button>}
                >
                    <Field label={t('team_leader_label')} hideLabel>{p => (
                        <Select {...p} icon={UsersIcon} value={bulkLeaderId} onChange={e => setBulkLeaderId(e.target.value)}
                            options={[{ value: '', label: t('team_leader_none') }, ...teamLeaders.map(l => ({ value: l.id, label: nameOf(l) }))]} />
                    )}</Field>
                    <Button variant="primary" onClick={applyBulkTeam} busy={bulkSaving}>{t('bulk_assign_apply')}</Button>
                </SelectionBar>
            )}

            {/* Under its header and filters, where the list goes; it was the old spinner instead of the whole page (PR 190). */}
            {/* Nothing yet for this company, and nothing failed: on the first paint too, and on another company. */}
            {!result && !failed
                ? <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                : (
                    <DataList
                        caption={modules.label('employees')}
                        columns={columns}
                        rows={employees}
                        rowKey={e => e.id}
                        card={e => (
                            <ListCard
                                title={<span className="ui-person">{checkbox(e)}{name(e)}</span>}
                                status={statusBadge(e)}
                                details={[
                                    { icon: EnvelopeSimpleIcon, text: <bdi>{e.email}</bdi> },
                                    { icon: IdentificationBadgeIcon, text: roleWord(e.role) },
                                    ...(names === 'missing' ? [{ icon: TranslateIcon, text: missing(e) }] : []),
                                    ...(e.role === 'EMPLOYEE' ? [{ icon: UsersThreeIcon, text: teamOf(e) }] : []),
                                    ...(e.signInLockedUntil || e.ownPasswordPausedUntil ? [{ icon: LockIcon, text: lock(e) }] : []),
                                ]}
                                foot={<>{resultCell(e) ?? <span />}{canActOnPeople && actions(e)}</>}
                            />
                        )}
                        footer={<Pager page={page} pageCount={totalPages} onPage={setPage} summary={countOf(t, locale, total, 'employees')} />}
                        empty={failed
                            ? <EmptyState icon={WarningCircleIcon} title={t('employees_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                            : <EmptyState icon={UsersIcon} title={t('no_employees_found')} action={filtersOn > 0 || search
                                ? <Button variant="quiet" onClick={resetFilters}>{t('ui_reset_filters')}</Button>
                                : can('employees.create') && <ButtonLink href="/dashboard/employees/new" variant="primary" icon={UserPlusIcon}>{t('add_employee')}</ButtonLink>} />}
                    />
                )}

            {/* Neither can be undone, so both are in the danger colour; resetting points was amber. */}
            <ConfirmDialog
                open={!!resetConfirm}
                title={t('reset_points')}
                body={`${t('reset_points_question').replace('{name}', resetConfirm?.name ?? '')} ${t('undone_warning_plain')}`}
                confirmLabel={t('reset_points')}
                danger
                onConfirm={() => resetConfirm && resetPoints(resetConfirm.id)}
                onCancel={() => setResetConfirm(null)}
            />
            <ConfirmDialog
                open={!!deleteConfirm}
                title={t('delete_employee')}
                body={`${t('delete_employee_question').replace('{name}', deleteConfirm?.name ?? '')} ${t('undone_warning_plain')}`}
                confirmLabel={t('delete_employee')}
                danger
                onConfirm={confirmDelete}
                onCancel={() => setDeleteConfirm(null)}
            />
            {lifting && (
                <SuspensionPayDialog
                    name={nameOf(lifting.emp)}
                    asked={lifting.asked}
                    onCancel={() => setLifting(null)}
                    onConfirm={answer => setSuspended(lifting.emp, false, answer)}
                />
            )}
        </Page>
    )
}
