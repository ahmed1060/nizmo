'use client'

import { Fragment } from 'react'
import useSWR from 'swr'
import { CalendarBlankIcon, CalendarCheckIcon, CoinsIcon, FileArrowDownIcon, HourglassIcon, ReceiptIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Button, ButtonExternal, DataList, EmptyState, ListCard, Pager, pageInRange, ProblemNote, Section, StatusBadge, TotalTiles, type Column } from '@/components/ui'
import { formatDay } from '@/components/records/types'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import { countOf } from '@/lib/plural'
import { useWhen } from '@/lib/useWhen'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { useAddressPage } from '@/components/filters/useAddressState'
import { claimBadges, figuresAge, taxClaimsUrl, TAX_PAGE, type TaxClaimRow, type TaxPosition as Position } from '@/lib/tax-claims'
import TaxNotices from './TaxNotices'
import TaxExportLink from './TaxExportLink'
import TaxUpload from './TaxUpload'
import ResponsibleAccountant from './ResponsibleAccountant'

/**
 * A client's tax position, for the company's people (CLIENT_PORTAL_PLAN.md
 * §3.5; DESIGN.md §5.5, A client's tax position, for the company's people):
 * a section on the client's page with the day the figures are from, how long
 * it's been once that's 30 days (§4.3), what's owed, and its open claims on
 * the Tax Authority's portal, the longest overdue first, 5 to a page, so the client's other sections stay in
 * reach.
 *
 * The claims come from the portal's file, or from the office's tax server
 * where the company chose it, which leaves nothing to upload
 * (TAX_SERVER_PLAN.md). Whoever may update
 * tax positions uploads it from the section's heading (§4.1), before the
 * first file too; an archived client's figures stay as they were. With the
 * upload comes How to get the portal's file (§10, step 4c, PR 320), at the
 * end of the line that names the file.
 *
 * At its foot, before the first file too, the client's responsible
 * accountant, picked by whoever may edit clients (`picks`), with whether
 * the client's people can write to them (§7, step 9b, PR 343).
 *
 * Once there's a file, Download the statement comes before the upload, for
 * whoever sees the section, archived clients too: the client's tax position
 * statement, in a tab of its own (§8, §12 step 12b, PR 353).
 */
export default function TaxPosition({ clientId, manages = false, picks = false, editsProfile = () => false }: {
    clientId: string
    manages?: boolean
    picks?: boolean
    /** Whether the viewer may edit a person's profile, where the accountant's number is changed. */
    editsProfile?: (person: { id: string; role: string }) => boolean
}) {
    const { t, locale } = useLanguage()
    const when = useWhen()
    const [page, setPage] = useAddressPage('tax.page')
    const url = taxClaimsUrl(clientId, page)
    // The claims on screen stay up while the next page loads, so what's read says which address and which client
    // it was read for (lib/swr-scoped.ts). A page gone back to is asked for again, however lately it was read:
    // what was kept of it may be an earlier file's.
    const { data: scoped, error, isValidating, mutate } = useSWR(scopedKey(url, clientId), scopedFetcher, { keepPreviousData: true, dedupingInterval: 0 })
    const body = forScope<{ data: Position }>(scoped, clientId)?.data
    // The page asked for didn't load: the claims kept up from another page don't stand in for it.
    const failed = loadFailed(scoped, error, url)
    // On a page past the last, as the claims became fewer, it goes to the last there is.
    const pageCount = Math.ceil((body?.total ?? 0) / TAX_PAGE)
    useAdjustOnChange([pageCount], () => setPage(p => pageInRange(p, pageCount)))

    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const money = (n: number) => `${n.toLocaleString(intl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const count = (n: number) => n.toLocaleString(intl)
    const day = (d: string) => formatDay(d, locale)
    // A day kept on one line, so a period breaks between its two days and not inside one.
    const whole = (d: string) => day(d).replace(/ /g, '\u00a0')

    if (!body || failed) {
        return (
            <Section title={t('tax_position')}>
                {error
                    ? <div className="ui-panel"><EmptyState icon={WarningCircleIcon} title={t('tax_position_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} /></div>
                    : <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('tax_position_loading')} /></div>}
            </Section>
        )
    }

    const { position, totals, claims, total } = body
    // Its letters, alerts and notifications, in a section of their own under this one.
    const notices = body.fromAuthority && <TaxNotices clientId={clientId} archived={body.client.archived} />
    const fromServer = body.source === 'OFFICE_SERVER'
    // Saved, the section reads itself again. No file where the office's server sends the claims.
    const upload = manages && !body.client.archived && !fromServer ? <TaxUpload clientId={clientId} onSaved={() => { void mutate() }} /> : undefined
    // How to get the portal's file, for whoever has the upload: after the line that names the file, not on the
    // heading, which the upload's button fills on a phone.
    const how = upload ? <> <TaxExportLink /></> : null
    // The portal refused the client's password, so its figures stand still: over them, until it accepts one.
    const refused = body.passwordRefusedAt && (
        <ProblemNote title={t('tax_password_refused_title')}>
            {t(position ? 'tax_password_refused_body' : 'tax_password_refused_no_figures').replace('{when}', when(body.passwordRefusedAt)).replace('{date}', position ? day(position.asOf) : '')}
        </ProblemNote>
    )
    if (!position) {
        return (
            <>
                <Section title={t('tax_position')} action={upload}>
                    {refused}
                    <div className="ui-panel"><EmptyState icon={ReceiptIcon} title={t('tax_position_none')} detail={<>{t(fromServer && !body.client.archived ? 'tax_position_none_server' : 'tax_position_none_detail')}{how}</>} /></div>
                    <ResponsibleAccountant clientId={clientId} accountant={body.accountant} archived={body.client.archived} picks={picks} editsProfile={editsProfile} onSaved={() => mutate()} />
                </Section>
                {notices}
            </>
        )
    }

    // Not updated for N days (§4.3, PR 321): from 30 days after the day the figures are from, to today where the
    // company is. Not on an archived client, whose figures stay as they were.
    const age = body.client.archived ? null : figuresAge(position.asOf, body.today)
    const old = age !== null && <> <StatusBadge tone="waiting">{t('tax_not_updated').replace('{days}', countOf(t, locale, age, 'days'))}</StatusBadge></>
    // Who uploaded it is a name: kept apart from the words around it, whichever way they read.
    const sentToday = position.sentAt && position.uploadedOn === body.today
    const [before, after = ''] = t(position.sentAt ? (sentToday ? 'tax_figures_sent_today' : 'tax_figures_sent_on') : position.uploadedBy ? 'tax_figures_from_by' : 'tax_figures_from')
        .replace('{time}', position.sentAt ? new Date(position.sentAt).toLocaleTimeString(intl, { hour: 'numeric', minute: '2-digit', hour12: true }) : '')
        .replace('{date}', day(position.asOf)).replace('{day}', day(position.uploadedOn)).split('{name}')

    const late = (c: TaxClaimRow) => countOf(t, locale, c.daysLate, 'days')
    // As it's typed into the portal: Latin digits, left to right.
    const number = (c: TaxClaimRow) => <bdi dir="ltr" className="ui-num">{c.claimNumber}</bdi>
    const period = (c: TaxClaimRow) => c.periodStart && c.periodEnd
        ? t('tax_period').replace('{from}', whole(c.periodStart)).replace('{to}', whole(c.periodEnd))
        : whole(c.periodStart || c.periodEnd || c.dueDate)
    const badges = (c: TaxClaimRow) => claimBadges(c).map((badge, i) => (
        <Fragment key={badge}>
            {i > 0 && ' '}
            <StatusBadge tone={badge === 'late' ? 'problem' : 'waiting'}>{t(badge === 'late' ? 'tax_badge_late' : 'tax_badge_partly_paid')}</StatusBadge>
        </Fragment>
    ))

    const columns: Column<TaxClaimRow>[] = [
        { key: 'number', header: t('tax_col_number'), cell: number },
        { key: 'item', header: t('tax_col_item'), cell: c => <bdi>{c.item}</bdi> },
        { key: 'period', header: t('tax_col_period'), cell: c => (c.periodStart || c.periodEnd ? period(c) : null) },
        { key: 'original', header: t('tax_col_original'), align: 'end', cell: c => <span className="ui-nowrap">{money(c.originalAmount)}</span> },
        { key: 'paid', header: t('tax_paid'), align: 'end', cell: c => <span className="ui-nowrap">{money(c.paidAmount)}</span> },
        { key: 'remaining', header: t('tax_col_remaining'), align: 'end', cell: c => <strong className="ui-nowrap">{money(c.remainingAmount)}</strong> },
        {
            key: 'due', header: t('tax_col_due'),
            cell: c => <><div className="ui-nowrap">{day(c.dueDate)}</div>{c.daysLate > 0 && <div className="ui-hint">{t('tax_days_late').replace('{days}', late(c))}</div>}</>,
        },
        { key: 'status', header: t('tax_col_status'), cell: badges },
    ]

    // The statement, as the client's area has it, before the upload.
    const actions = (
        <span className="ui-section-actions">
            <ButtonExternal icon={FileArrowDownIcon} href={`/dashboard/clients/${clientId}/tax-statement`}>{t('tax_statement_download')}</ButtonExternal>
            {upload}
        </span>
    )

    return (
        <>
            <Section title={t('tax_position')} action={actions}>
                <p className="ui-hint">{before}{position.uploadedBy && <bdi>{position.uploadedBy}</bdi>}{after}{old}{how}</p>
                {refused}
                <TotalTiles items={[
                    { label: t('tax_owed'), value: money(totals.remaining) },
                    { label: t('tax_open_claims'), value: count(totals.open) },
                    { label: t('tax_late_claims'), value: count(totals.late) },
                    { label: t('tax_paid'), value: money(totals.paid) },
                ]} />
                <DataList
                    caption={t('tax_claims_caption')}
                    columns={columns}
                    rows={claims}
                    rowKey={c => c.id}
                    card={c => (
                        <ListCard
                            title={<bdi>{c.item}</bdi>}
                            status={claimBadges(c).length > 0 ? <>{badges(c)}</> : undefined}
                            details={[
                                { icon: ReceiptIcon, text: number(c) },
                                ...(c.periodStart || c.periodEnd ? [{ icon: CalendarBlankIcon, text: period(c) }] : []),
                                {
                                    icon: CalendarCheckIcon,
                                    text: c.daysLate > 0
                                        ? t('tax_due_on_late').replace('{date}', day(c.dueDate)).replace('{days}', late(c))
                                        : t('tax_due_on').replace('{date}', day(c.dueDate)),
                                },
                                { icon: CoinsIcon, text: <span className="ui-num">{money(c.originalAmount)} − {money(c.paidAmount)} = <strong>{money(c.remainingAmount)}</strong></span> },
                            ]}
                        />
                    )}
                    footer={<Pager page={pageInRange(page, pageCount)} pageCount={pageCount} onPage={setPage} summary={countOf(t, locale, total, 'claims')} />}
                    empty={<EmptyState icon={ReceiptIcon} title={t('tax_no_open_claims')} detail={t('tax_no_open_claims_detail').replace('{date}', day(position.asOf))} />}
                />
                <ResponsibleAccountant clientId={clientId} accountant={body.accountant} archived={body.client.archived} picks={picks} editsProfile={editsProfile} onSaved={() => mutate()} />
            </Section>
            {notices}
        </>
    )
}
