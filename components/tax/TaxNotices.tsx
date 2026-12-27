'use client'

import { useEffect, useId, useRef, useState } from 'react'
import useSWR from 'swr'
import { CalendarBlankIcon, EnvelopeSimpleIcon, HourglassIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Button, DataList, EmptyState, FilterPills, ListCard, Pager, pageInRange, Section, StatusBadge, type Column, type StatusTone } from '@/components/ui'
import { formatDay } from '@/components/records/types'
import { useAddressPage, useAddressState } from '@/components/filters/useAddressState'
import { countOf } from '@/lib/plural'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { noticeKind, NOTICES_PAGE, staleLines, taxNoticesUrl, type NoticeKind, type TaxNoticeRow, type TaxNotices as Notices } from '@/lib/tax-notices'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'

const TONE: Record<NoticeKind, StatusTone> = { LETTERS: 'progress', ALERTS: 'waiting', BELL: 'neutral' }

/** What an alert or a notification says, in the portal's own words: two lines of it, and Show more where that cuts it. */
function NoticeText({ text }: { text: string }) {
    const { t } = useLanguage()
    const id = useId()
    const box = useRef<HTMLDivElement>(null)
    const [open, setOpen] = useState(false)
    const [cut, setCut] = useState(false)
    // Measured, as what fits in two lines depends on the screen. Open, it isn't cut, so what was found stands.
    useEffect(() => {
        const el = box.current
        if (!el || open) return
        const observer = new ResizeObserver(() => { if (el.clientHeight) setCut(el.scrollHeight > el.clientHeight + 1) })
        observer.observe(el)
        return () => observer.disconnect()
    }, [open, text])
    return (
        <>
            <div ref={box} id={id} className={`ui-hint${open ? '' : ' ui-clamp'}`}><bdi>{text}</bdi></div>
            {(cut || open) && <Button variant="quiet" size="sm" className="ui-notice-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{t(open ? 'tax_notice_less' : 'tax_notice_more')}</Button>}
        </>
    )
}

/**
 * What the Tax Authority sent a client, for the company's people
 * (TAX_SERVER_PLAN.md; DESIGN.md §5.5, From the Tax Authority): its official
 * letters, alerts and bell notifications as the office's tax server read
 * them, in one list, the newest first, 5 to a page, with a filter. A letter
 * is a line here, never its file.
 */
export default function TaxNotices({ clientId }: { clientId: string }) {
    const { t, locale } = useLanguage()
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
    const badge = (n: TaxNoticeRow) => <StatusBadge tone={TONE[n.kind]}>{t(`tax_notice_${n.kind}`)}</StatusBadge>
    // Under its title: a letter's number, as it's typed into the portal, and what it or the alert says.
    const under = (n: TaxNoticeRow) => {
        const [before, after = ''] = t('tax_notice_number').split('{number}')
        const [label, rest = ''] = t('tax_notice_importance').split('{importance}')
        return (
            <>
                {n.kind === 'LETTERS' && <div className="ui-hint">{before}<bdi dir="ltr" className="ui-num">{n.number}</bdi>{after}</div>}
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
                        status={badge(n)}
                        details={n.day ? [{ icon: CalendarBlankIcon, text: day(n.day) }] : []}
                        foot={hasMore(n) && <div className="ui-notice-foot">{under(n)}</div>}
                    />
                )}
                footer={<Pager page={pageInRange(page, pageCount)} pageCount={pageCount} onPage={setPage} summary={countOf(t, locale, body.total, 'tax_notices')} />}
                empty={<EmptyState icon={EnvelopeSimpleIcon} title={t(kind ? `tax_notices_none_${kind}` : 'tax_notices_none')} detail={t('tax_notices_none_detail')} />}
            />
        </Section>
    )
}
