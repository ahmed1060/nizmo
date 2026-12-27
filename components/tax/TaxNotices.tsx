'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { CalendarBlankIcon, EnvelopeSimpleIcon, HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { Button, DataList, EmptyState, FilterPills, ListCard, Pager, pageInRange, Section, StatusBadge, type Column } from '@/components/ui'
import { formatDay } from '@/components/records/types'
import { LetterNumber, NoticeKindBadge, NoticeText } from './NoticeParts'
import { useAddressPage, useAddressState } from '@/components/filters/useAddressState'
import { countOf } from '@/lib/plural'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { noticeKind, NOTICES_PAGE, staleLines, taxNoticesUrl, type NoticeKind, type TaxNoticeRow, type TaxNotices as Notices } from '@/lib/tax-notices'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useCan } from '@/lib/useCan'

/**
 * What the Tax Authority sent a client, for the company's people
 * (TAX_SERVER_PLAN.md; DESIGN.md §5.5, From the Tax Authority): its official
 * letters, alerts and bell notifications as the office's tax server read
 * them, in one list, the newest first, 5 to a page, with a filter. A letter
 * is a line here, never its file. Each says whether the client's people see
 * it, and whoever may update tax positions shows it to them or hides it.
 */
export default function TaxNotices({ clientId, archived }: { clientId: string; archived: boolean }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { can } = useCan()
    /** The line being shown or hidden. */
    const [changing, setChanging] = useState<string | null>(null)
    const [page, setPage] = useAddressPage('notices.page')
    const [picked, setPicked] = useAddressState<NoticeKind | ''>('notices.kind', '', value => noticeKind(value) !== null)
    const kind = picked || null
    const url = taxNoticesUrl(clientId, kind, page)
    // As the claims above are read: the address and the client what's on screen is for (components/tax/TaxPosition.tsx).
    const { data: scoped, error, isValidating, mutate } = useSWR(scopedKey(url, clientId), scopedFetcher, { keepPreviousData: true, dedupingInterval: 0 })
    const body = forScope<{ data: Notices }>(scoped, clientId)?.data
    const failed = loadFailed(scoped, error, url)
    const pageCount = Math.ceil((body?.total ?? 0) / NOTICES_PAGE)
    useAdjustOnChange([pageCount], () => setPage(p => pageInRange(p, pageCount)))

    const filter = (
        <FilterPills label={t('tax_notices_filter')} value={picked} onChange={value => { setPicked(value); setPage(1) }} items={[
            { value: '', label: t('tax_notices_all') },
            { value: 'LETTERS', label: t('tax_section_LETTERS') },
            { value: 'ALERTS', label: t('tax_section_ALERTS') },
            { value: 'BELL', label: t('tax_notices_BELL') },
        ]} />
    )
    if (!body || failed) {
        return (
            <Section title={t('tax_from_authority')} action={filter}>
                {error
                    ? <div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={t('tax_notices_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} /></div>
                    : <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('tax_notices_loading')} /></div>}
            </Section>
        )
    }

    const day = (d: string) => formatDay(d, locale)
    const badge = (n: TaxNoticeRow) => <NoticeKindBadge kind={n.kind} />
    const forClient = (n: TaxNoticeRow) => n.visible
        ? <StatusBadge tone="good">{t('portal_section_visible')}</StatusBadge>
        : <StatusBadge tone="neutral">{t('tax_notice_staff_only')}</StatusBadge>
    const setVisible = async (n: TaxNoticeRow, visible: boolean) => {
        setChanging(n.id)
        try {
            const res = await fetch(`/api/tax-notices/${encodeURIComponent(n.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visible }) })
            if (!res.ok) showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
            await mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            setChanging(null)
        }
    }
    // An archived client's people see nothing, so there it's only hidden.
    const mayChange = can('tax.manage')
    const change = (n: TaxNoticeRow) => {
        if (!mayChange || (archived && !n.visible)) return null
        const label = t(n.visible ? 'portal_section_hide' : 'portal_section_show')
        return <Button size="sm" aria-label={`${label}: ${n.title}`} busy={changing === n.id} disabled={changing !== null} onClick={() => { void setVisible(n, !n.visible) }}>{label}</Button>
    }
    // Under its title: a letter's number, as it's typed into the portal, and what it or the alert says.
    const under = (n: TaxNoticeRow) => {
        const [label, rest = ''] = t('tax_notice_importance').split('{importance}')
        return (
            <>
                {n.kind === 'LETTERS' && <LetterNumber number={n.number} />}
                {n.text && n.text !== n.title && <NoticeText text={n.text} />}
                {n.importance && <div className="ui-hint">{label}<bdi>{n.importance}</bdi>{rest}</div>}
                {n.kind === 'LETTERS' && !n.fileReady && <div className="ui-hint">{t('tax_notice_no_file')}</div>}
            </>
        )
    }
    const hasMore = (n: TaxNoticeRow) => n.kind === 'LETTERS' || !!n.importance || (!!n.text && n.text !== n.title)
    const columns: Column<TaxNoticeRow>[] = [
        { key: 'kind', header: t('tax_notices_col_kind'), cell: badge },
        { key: 'subject', header: t('tax_notices_col_subject'), cell: n => <><div className="ui-item-title"><bdi>{n.title}</bdi></div>{under(n)}</> },
        { key: 'date', header: t('tax_notices_col_date'), cell: n => (n.day ? <span className="ui-nowrap">{day(n.day)}</span> : null) },
        { key: 'client', header: t('tax_notices_col_client'), cell: forClient },
        ...(mayChange ? [{ key: 'change', header: t('actions_label'), hideHeader: true, align: 'end' as const, cell: change }] : []),
    ]
    const stale = staleLines(body.stale, kind)

    return (
        <Section title={t('tax_from_authority')} action={filter}>
            {stale.map(({ what, readOn }) => (
                <p key={what} className="ui-hint">{t(readOn ? 'tax_notices_stale' : 'tax_notices_stale_none').replace('{what}', t(`tax_notices_the_${what}`)).replace('{date}', readOn ? day(readOn) : '')}</p>
            ))}
            <DataList
                caption={t('tax_from_authority')}
                columns={columns}
                rows={body.notices}
                rowKey={n => n.id}
                card={n => (
                    <ListCard
                        title={<bdi>{n.title}</bdi>}
                        status={<span className="ui-badge-row">{badge(n)}{forClient(n)}</span>}
                        details={n.day ? [{ icon: CalendarBlankIcon, text: day(n.day) }] : []}
                        note={hasMore(n) && <div className="ui-notice-foot">{under(n)}</div>}
                        foot={change(n)}
                    />
                )}
                footer={<Pager page={pageInRange(page, pageCount)} pageCount={pageCount} onPage={setPage} summary={countOf(t, locale, body.total, 'tax_notices')} />}
                empty={<EmptyState icon={EnvelopeSimpleIcon} title={t(kind ? `tax_notices_none_${kind}` : 'tax_notices_none')} detail={t('tax_notices_none_detail')} />}
            />
        </Section>
    )
}
