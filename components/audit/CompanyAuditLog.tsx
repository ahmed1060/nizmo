'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { HourglassIcon, LightningIcon, MagnifyingGlassIcon, ScrollIcon, ShapesIcon, UserIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { EntryDetails, toneOfAct } from '@/components/audit/EntryDetails'
import DateRangePicker from '@/components/DateRangePicker'
import { useListAddress, useSearchField } from '@/components/filters/useListAddress'
import {
    Button, DataList, EmptyState, Field, FilterBar, ItemTitle, ListCard, Page, PageHeader, Pager, SearchInput, SearchSelect, Select, StatusBadge,
    type Column,
} from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import type { CompanyAuditEntry, CompanyAuditList, DoneByKind } from '@/lib/company-audit'
import { countOf } from '@/lib/plural'
import type { SWRError } from '@/lib/swr-fetcher'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import type { TranslationKey } from '@/lib/translations'

/**
 * A company's own audit log, for its people whose role has it (ROLES_PLAN.md
 * §3.2, audit-view; mockup 3LuhZhPvRmxj7Sd9GSPVwN): who did what in it and
 * when. Each entry's item is said by its name, where the Super Admin's list
 * gives its ID, and nothing is rolled back from here. What a reader may not
 * see never reaches this page: the server leaves it out (lib/company-audit.ts)
 * and says that it did.
 */
const LIMIT = 20
const FILTERS = ['search', 'doneBy', 'entityType', 'action', 'startDate', 'endDate'] as const
const DONE_BY_LABEL: Record<DoneByKind, TranslationKey> = { NIZMO: 'audit_by_nizmo', CLIENT: 'audit_by_client', SYSTEM: 'audit_by_system' }

export default function CompanyAuditLog() {
    const { t, locale } = useLanguage()
    const { picked, go } = useListAddress('/dashboard/audit-logs')
    const filters = Object.fromEntries(FILTERS.map(k => [k, picked.get(k) || ''])) as Record<typeof FILTERS[number], string>
    const page = Math.max(1, Number(picked.get('page')) || 1)
    const { query, setQuery, clear } = useSearchField(filters.search, go)

    const asked = new URLSearchParams({ page: String(page), limit: String(LIMIT) })
    for (const k of FILTERS) if (filters[k]) asked.set(k, filters[k])
    const listUrl = `/api/audit-logs?${asked.toString()}`
    // The rows stay up while the next page loads, not across filters. Names
    // come in the page's language, so another language asks again.
    const scope = [locale, ...FILTERS.map(k => filters[k])].join('/')
    const { data, error, isValidating, mutate } = useSWR(scopedKey(listUrl, scope), scopedFetcher, { keepPreviousData: true })
    // Another language asks at the same address, so what's kept from the last one doesn't count either.
    const failed = loadFailed(data, error, listUrl) || (!!error && !forScope(data, scope))
    const listed: CompanyAuditList | null = failed ? null : forScope(data, scope)?.data ?? null
    // What the filters offer is the same whatever is picked, so they keep it while a list loads.
    const offered: CompanyAuditList['offered'] = data?.body?.data?.offered ?? { people: [], doneBy: [], items: [], actions: [] }
    // Past the last page, as a link to a page there no longer is: to the last there is.
    const pastTheEnd = !!listed && listed.data.length === 0 && listed.totalPages > 0 && page > listed.totalPages
    useEffect(() => {
        if (pastTheEnd) go({ page: String(listed.totalPages) })
    }, [pastTheEnd, listed?.totalPages, go])

    const dateLocale = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const label = (prefix: 'audit_action_' | 'audit_entity_', code: string) => t(`${prefix}${code}` as TranslationKey) || code
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, locale)
    const sorted = (prefix: 'audit_action_' | 'audit_entity_', codes: readonly string[]) => codes.map(code => ({ value: code, label: label(prefix, code) })).sort(byLabel)

    const filtersOn = (filters.doneBy ? 1 : 0) + (filters.entityType ? 1 : 0) + (filters.action ? 1 : 0) + (filters.startDate || filters.endDate ? 1 : 0)
    const resetFilters = () => {
        clear()
        go(Object.fromEntries(FILTERS.map(k => [k, ''])))
    }

    const when = (entry: CompanyAuditEntry) => <span className="ui-nowrap">{new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}</span>
    const itemName = ({ item }: CompanyAuditEntry) => item.name && (item.href ? <Link className="ui-item-link" prefetch={false} href={item.href}><bdi>{item.name}</bdi></Link> : <bdi>{item.name}</bdi>)
    const by = ({ by }: CompanyAuditEntry): { name: string; as?: string } => {
        switch (by.kind) {
            case 'person': return { name: by.name, as: t(`audit_value_${by.role}` as TranslationKey) || by.role }
            case 'nizmo': return { name: t('audit_by_nizmo') }
            case 'client': return by.name ? { name: by.name, as: t('audit_by_client') } : { name: t('audit_by_client') }
            case 'system': return { name: t('audit_by_system'), as: t('audit_by_automated') }
        }
    }
    const details = (entry: CompanyAuditEntry) => entry.hidden
        ? <div className="ui-report-block"><span className="ui-hint">{t('audit_details_hidden')}</span></div>
        : <EntryDetails entry={entry} />

    const columns: Column<CompanyAuditEntry>[] = [
        { key: 'when', header: t('audit_when'), cell: when },
        { key: 'action', header: t('audit_what'), cell: entry => <StatusBadge tone={toneOfAct(entry.action)}>{label('audit_action_', entry.action)}</StatusBadge> },
        {
            key: 'item', header: t('audit_item'), cell: entry => entry.item.name
                ? <ItemTitle title={itemName(entry)} detail={label('audit_entity_', entry.item.type)} />
                : <ItemTitle title={label('audit_entity_', entry.item.type)} />,
        },
        { key: 'by', header: t('audit_by'), cell: entry => <ItemTitle title={<span className="ui-nowrap">{by(entry).name}</span>} detail={by(entry).as} /> },
        { key: 'details', header: t('details'), cell: details },
    ]

    let list: ReactNode
    if (!listed || pastTheEnd) {
        list = failed ? (
            <div className="ui-panel">
                <EmptyState icon={WarningCircleIcon} title={t('audit_load_failed')} detail={(error as SWRError).info?.error}
                    action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
            </div>
        ) : (
            <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
        )
    } else {
        list = (
            <DataList
                caption={t('audit_logs')}
                columns={columns}
                rows={listed.data}
                rowKey={entry => entry.id}
                empty={filtersOn > 0 || filters.search
                    ? <EmptyState icon={MagnifyingGlassIcon} title={t('audit_none_match')} />
                    : <EmptyState icon={ScrollIcon} title={t('audit_none')} />}
                card={entry => (
                    <ListCard
                        title={label('audit_action_', entry.action)}
                        details={[
                            { icon: ShapesIcon, text: <span>{label('audit_entity_', entry.item.type)}{entry.item.name && <>{t('list_separator')}{itemName(entry)}</>}</span> },
                            { icon: UserIcon, text: [by(entry).name, by(entry).as].filter(Boolean).join(t('list_separator')) },
                            { icon: LightningIcon, text: when(entry) },
                        ]}
                        foot={details(entry)}
                    />
                )}
                footer={<Pager page={page} pageCount={listed.totalPages} onPage={p => go({ page: String(p) })} summary={countOf(t, locale, listed.total, 'logged')} />}
            />
        )
    }

    return (
        <Page>
            <PageHeader title={t('audit_logs')} subtitle={t('audit_company_subtitle')} />
            <FilterBar
                search={<Field label={t('audit_company_search')} hideLabel>{p => (
                    <SearchInput {...p} name="search" autoComplete="off" placeholder={t('audit_company_search')} value={query} onChange={e => setQuery(e.target.value)} />
                )}</Field>}
                activeCount={filtersOn}
                onReset={filtersOn > 0 || query ? resetFilters : undefined}
            >
                <Field label={t('audit_by')} hideLabel>{p => (
                    <SearchSelect {...p} icon={UserIcon} name="doneBy" value={filters.doneBy} onValueChange={v => go({ doneBy: v })}
                        options={[
                            { value: '', label: t('audit_by_anyone') },
                            ...offered.people.map(person => ({ value: person.id, label: person.name })).sort(byLabel),
                            ...offered.doneBy.map(kind => ({ value: kind, label: t(DONE_BY_LABEL[kind]) })),
                        ]} />
                )}</Field>
                <Field label={t('audit_item')} hideLabel>{p => (
                    <Select {...p} icon={ShapesIcon} name="entityType" value={filters.entityType} onChange={e => go({ entityType: e.target.value })}
                        options={[{ value: '', label: t('audit_any_item') }, ...sorted('audit_entity_', offered.items)]} />
                )}</Field>
                <Field label={t('audit_what')} hideLabel>{p => (
                    <SearchSelect {...p} icon={LightningIcon} name="action" value={filters.action} onValueChange={v => go({ action: v })}
                        options={[{ value: '', label: t('audit_any_action') }, ...sorted('audit_action_', offered.actions)]} />
                )}</Field>
                <DateRangePicker hideLabel dateFrom={filters.startDate} dateTo={filters.endDate} onChange={(startDate, endDate) => go({ startDate, endDate })} />
            </FilterBar>
            {list}
        </Page>
    )
}
