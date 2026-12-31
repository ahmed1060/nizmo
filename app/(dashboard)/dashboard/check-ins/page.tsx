'use client'

import { Fragment, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import {
    BuildingsIcon, CheckCircleIcon, CheckIcon, ClockIcon, DeviceMobileIcon, HourglassIcon, MapPinIcon, ProhibitIcon,
    UserFocusIcon, WarningCircleIcon, WarningIcon, XIcon,
} from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import { FlaggedFaceDialog } from '@/components/FacePhoto'
import {
    BarsByPart, Button, Card, DataList, Details, EmptyState, ItemTitle, ListCard, Page, PageHeader, RowMenu, Section, StatusBadge, type Column,
} from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { companyNameIn } from '@/lib/company-name'
import { nameIn } from '@/lib/names'
import { useToast } from '@/context/ToastContext'
import { refusalOf } from '@/lib/api-error-text'
import { googleMapsLink } from '@/lib/attendance/geo'
import { fetcher, SWRError } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'
import { ActionStarts, useBusyAction } from '@/lib/useBusyAction'
import { useLive, useWantedChannels } from '@/components/LiveUpdates'
import { useArrivalsIn } from '@/components/useArrivals'
import { attendanceTopics } from '@/lib/live-updates'
import { useViewer } from '@/lib/useCan'
import { RejectRequest, decideRequest, punchDay, punchTime } from '../requests/AttendanceDialogs'

/**
 * The Super Admin's check-in review (ATTENDANCE_PLAN.md §9.6, §13.7), on the
 * building blocks (UI_PLAN.md §5 step 5, Operations part 1).
 *
 * First, a sudden rise in a company's refused check-ins that nobody has
 * looked into yet (§13.4): how many and since when beside what's usual
 * there, why, and whose. The red notice about it opens here, and goes for
 * every Super Admin once one of them marks it reviewed.
 *
 * Next, the check-ins waiting for them: those our app couldn't prove came
 * from itself, while attestation is in testing. Each shows where it was
 * taken and how it compares to the place, to accept or reject. The
 * companies' own flagged check-ins are on the Requests page instead.
 *
 * Then, across every company over the last 30 days, what came in, what was
 * flagged and what was refused, and why. A company with a sudden run of
 * refusals is under attack or has a broken app release.
 *
 * Both draw themselves again as the companies it lists check in, or one
 * not listed yet checks in for the first time in 30 days, at most every 30
 * seconds while they keep coming (REALTIME_PLAN.md, part 4c).
 */

type Waiting = {
    id: string; companyName: string; companyNameAr?: string | null; name: string; nameAr?: string | null; at: string; direction: string | null; flagReasons: string[]
    checkIn: { latitude?: number; longitude?: number; distanceMeters?: number; accuracyMeters?: number; ip?: string | null; attestationReason?: string | null } | null
    workLocation: { name: string } | null; phone: { model: string | null; platform: string } | null
}
type Integrity = { companyId: string; name: string; nameAr?: string | null; checkIns: number; accepted: number; flagged: number; refused: number; refusedBy: Record<string, number>; flaggedBy: Record<string, number> }
type Refused = { userId: string; name: string; nameAr?: string | null; phone: { model: string | null; platform: string } | null; refused: number; refusedBy: Record<string, number>; lastAt: string }
type Rise = { companyId: string; name: string; nameAr?: string | null; since: string; refused: number; usual: number; people: number; refusedBy: Record<string, number>; byPerson: Refused[] }
type Review = { rises?: Rise[]; queue: Waiting[]; integrity: Integrity[]; days: number }

/** How many of a rise's people show before View all. */
const RISE_PEOPLE = 5

export default function CheckInReviewPage() {
    const { t, locale } = useLanguage()
    // Whose it is, in the page's language (LATER_CHANGES_PLAN.md §3.1, step 8t).
    const personOf = (w: Pick<Waiting, 'name' | 'nameAr'>) => nameIn(locale, { en: w.name, ar: w.nameAr })
    const { showToast } = useToast()
    // Who is looking comes from the layout on the first paint, so a Super
    // Admin never sees "Access restricted" while the session loads.
    const viewer = useViewer()
    const isSuperAdmin = viewer?.role === 'SUPER_ADMIN'
    const { data, error, isValidating, mutate } = useSWR(isSuperAdmin ? '/api/admin/check-ins' : null, fetcher)
    const review: Review | null = data?.data ?? null
    // Drawn again as attendance changes in each company it lists, on a channel for each, once each (part 4c).
    useWantedChannels(isSuperAdmin && viewer ? attendanceTopics(viewer, null, (review?.integrity ?? []).map(r => r.companyId)) : [])
    // And part 2's requests, which each Super Admin hears for every company's
    // flagged check-ins: those waiting for them come in, and are decided,
    // wherever their company is. A company checking in for the first time in
    // 30 days, which isn't listed yet, says so on their own channel (found by
    // Codex on PR 265).
    useLive(['attendance', 'requests'], () => { void mutate() })
    // A check-in waiting, or a company's counts, that changed elsewhere is tinted; accepting or rejecting is their own.
    const shown = review ? [...review.queue.map(w => ({ key: w.id, row: w })), ...review.integrity.map(r => ({ key: r.companyId, row: r }))] : null
    const arrivals = useArrivalsIn(['attendance', 'requests'], '/api/admin/check-ins', shown, x => x.key)
    const action = useBusyAction(arrivals.own)
    const [rejecting, setRejecting] = useState<Waiting | null>(null)
    const [faceOf, setFaceOf] = useState<Waiting | null>(null)
    // The companies whose rise shows everyone it's of.
    const [everyone, setEveryone] = useState<string[]>([])

    if (!isSuperAdmin) return <AccessDenied superAdmins />

    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const sentence = (words: string) => words.charAt(0).toLocaleUpperCase(locale) + words.slice(1)
    const list = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(t('list_separator'))
    const platform = (w: Pick<Waiting, 'phone'>) => t(w.phone?.platform === 'IOS' ? 'audit_value_IOS' : 'audit_value_ANDROID')

    const accept = (w: Waiting) => action.run(w.id, async () => {
        // A flagged check-in is accepted, as the Requests page accepts the companies' own.
        const refused = await decideRequest({ id: w.id, kind: 'flagged' }, true, null)
        if (refused) return showToast(t(refused), 'error')
        showToast(t('chk_accepted_toast'), 'success')
        arrivals.saved()
        await mutate()
    })

    // Looked into: its alert goes, for every Super Admin.
    const reviewRise = (r: Rise) => action.run(`rise:${r.companyId}`, async () => {
        try {
            const res = await fetch('/api/admin/check-ins/rises/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId: r.companyId }) })
            if (!res.ok) return showToast(await refusalOf(res, t('error_generic')), 'error')
        } catch {
            return showToast(t('error_generic'), 'error')
        }
        showToast(t('chk_rise_reviewed_toast'), 'success')
        arrivals.saved()
        await mutate()
    })

    // Why it waits, in a sentence: the reasons' words, the first capitalised, as on the Requests page.
    const why = (w: Waiting) => {
        return sentence(list(w.flagReasons.map(r => t(`att_flag_${r}` as TranslationKey))))
    }
    // Where the phone said it was: how far and how exactly, the network it
    // was on, why the app wasn't verified (as the verifier said it, for
    // testing attestation), and the map.
    const attestReason = (reason: string) => {
        const [before, after] = t('chk_attest_reason').split('{reason}')
        return <>{before}<bdi translate="no">{reason}</bdi>{after}</>
    }
    const where = (w: Waiting): ReactNode => {
        const c = w.checkIn
        const map = c?.latitude !== undefined && c.longitude !== undefined
            ? <a href={googleMapsLink(c.latitude, c.longitude)} target="_blank" rel="noopener noreferrer">{t('requests_flagged_map')}</a>
            : null
        const parts: ReactNode[] = [
            c?.distanceMeters !== undefined ? t('req_flagged_distance').replace('{n}', num(c.distanceMeters)) : null,
            c?.accuracyMeters !== undefined ? t('req_flagged_accuracy').replace('{n}', num(Math.round(c.accuracyMeters))) : null,
            // The network address, and the verifier's own words: left to right
            // and never translated, as a code is (the interface audit).
            c?.ip ? <bdi dir="ltr" translate="no">{c.ip}</bdi> : null,
            c?.attestationReason ? attestReason(c.attestationReason) : null,
            map,
        ].filter(Boolean)
        return parts.length ? <span>{parts.map((p, i) => <span key={i}>{i > 0 && t('list_separator')}{p}</span>)}</span> : undefined
    }
    const when = (w: Waiting) => <span className="ui-nowrap">{punchDay(w.at, locale)}{t('list_separator')}{punchTime(w.at, locale)}</span>
    // In or out, and the place it was checked against: the company's own words, kept in their own direction.
    const place = (w: Waiting): ReactNode => {
        const direction = w.direction ? t(w.direction === 'IN' ? 'requests_flagged_in' : 'requests_flagged_out') : null
        if (!direction && !w.workLocation) return undefined
        return <span>{direction}{direction && w.workLocation && t('list_separator')}{w.workLocation && <bdi>{w.workLocation.name}</bdi>}</span>
    }
    const phone = (w: Pick<Waiting, 'phone'>): ReactNode => w.phone ? (w.phone.model ? <bdi>{w.phone.model}</bdi> : platform(w)) : undefined
    const company = (name: string) => <bdi>{name}</bdi>
    // On one line in a table, where the reasons' long lines squeezed a name onto two (found in the browser).
    const oneLine = (name: ReactNode) => <span className="ui-nowrap">{name}</span>

    const decisions = (w: Waiting) => (
        <span className="ui-row-actions">
            <Button size="sm" icon={CheckIcon} onClick={() => { void accept(w) }} disabled={action.running} busy={action.is(w.id)} aria-label={`${t('chk_accept')}: ${personOf(w)}`}>{t('chk_accept')}</Button>
            <Button size="sm" icon={XIcon} onClick={() => setRejecting(w)} disabled={action.running} aria-label={`${t('chk_reject')}: ${personOf(w)}`}>{t('chk_reject')}</Button>
            {/* The face photos, where the face check failed, as the Requests page offers them. */}
            {w.flagReasons.includes('FACE_UNVERIFIED') && (
                <RowMenu label={t('ui_more_actions_for').replace('{name}', personOf(w))} tooltip={t('ui_more_actions')}
                    items={[{ key: 'face', icon: UserFocusIcon, label: t('face_flag_see'), onSelect: () => setFaceOf(w) }]} />
            )}
        </span>
    )
    const waitingColumns: Column<Waiting>[] = [
        { key: 'company', header: t('chk_company'), cell: w => oneLine(company(companyNameIn(locale, { name: w.companyName, nameAr: w.companyNameAr }))) },
        { key: 'person', header: t('punch_person'), cell: w => <ItemTitle title={oneLine(personOf(w))} detail={phone(w)} /> },
        { key: 'when', header: t('punch_time'), cell: w => <ItemTitle title={when(w)} detail={place(w)} /> },
        { key: 'why', header: t('req_flagged_why'), cell: w => <ItemTitle title={why(w)} detail={where(w)} /> },
        { key: 'actions', header: t('actions_label'), hideHeader: true, align: 'end', cell: decisions },
    ]

    // Why, the most first: "30 outside the place, 8 location too vague".
    const reasons = (by: Record<string, number>, prefix: 'att_flag_' | 'att_refusal_') =>
        list(Object.entries(by).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${num(n)} ${t(`${prefix}${r}` as TranslationKey)}`)) || undefined
    // Refusals stand out where a company has any: an attack, or a broken app release.
    const refused = (r: Integrity) => r.refused > 0 ? <StatusBadge tone="problem">{num(r.refused)}</StatusBadge> : <span className="ui-num">{num(r.refused)}</span>
    const accepted = (r: Integrity) => t('chk_accepted_n').replace('{n}', num(r.accepted))
    const count = (n: number) => <span className="ui-num">{num(n)}</span>
    // Why, after the counts: each said under its own count, end-aligned, read as a column of ragged lines (found in the browser).
    const flaggedWhy = (r: Integrity) => reasons(r.flaggedBy, 'att_flag_')
    const refusedWhy = (r: Integrity) => reasons(r.refusedBy, 'att_refusal_')
    const countsWhy = (r: Integrity) => <>
        {flaggedWhy(r) && <div>{t('chk_flagged')}: {flaggedWhy(r)}</div>}
        {refusedWhy(r) && <div>{t('chk_refused')}: {refusedWhy(r)}</div>}
    </>
    const countColumns: Column<Integrity>[] = [
        { key: 'company', header: t('chk_company'), cell: r => oneLine(company(companyNameIn(locale, r))) },
        { key: 'checkIns', header: t('chk_checkins'), align: 'end', cell: r => count(r.checkIns) },
        { key: 'accepted', header: t('chk_accepted'), align: 'end', cell: r => count(r.accepted) },
        { key: 'flagged', header: t('chk_flagged'), align: 'end', cell: r => count(r.flagged) },
        { key: 'refused', header: t('chk_refused'), align: 'end', cell: refused },
        { key: 'why', header: t('req_flagged_why'), cell: countsWhy },
    ]

    // A rise nobody has looked into yet: the company, since when, how many beside what's usual, why, and whose.
    const refusal = (reason: string) => sentence(t(`att_refusal_${reason}` as TranslationKey))
    // One reason is its words alone; several, each with how many.
    const whyRefused = (p: Refused) => { const all = Object.keys(p.refusedBy); return all.length === 1 ? refusal(all[0]) : reasons(p.refusedBy, 'att_refusal_') }
    // Its time, with the day where that isn't the day it began.
    const lastOf = (r: Rise, p: Refused) => <span className="ui-nowrap">{p.lastAt.slice(0, 10) !== r.since.slice(0, 10) && <>{punchDay(p.lastAt, locale)}{t('list_separator')}</>}{punchTime(p.lastAt, locale)}</span>
    const refusedColumns = (r: Rise): Column<Refused>[] => [
        { key: 'person', header: t('punch_person'), cell: p => <ItemTitle title={personOf(p)} detail={phone(p)} detailIcon={DeviceMobileIcon} /> },
        { key: 'refused', header: t('chk_rise_attempts'), cell: p => count(p.refused) },
        { key: 'why', header: t('req_flagged_why'), cell: whyRefused },
        { key: 'last', header: t('chk_rise_last'), cell: p => lastOf(r, p) },
    ]
    const rise = (r: Rise) => {
        const shownPeople = everyone.includes(r.companyId) ? r.byPerson : r.byPerson.slice(0, RISE_PEOPLE)
        const name = companyNameIn(locale, r)
        return (
            <Fragment key={r.companyId}>
                <Card title={company(name)} subtitle={t('chk_rise_since').replace('{time}', punchTime(r.since, locale)).replace('{date}', punchDay(r.since, locale))} tone="problem">
                    <Details items={[
                        { label: t('chk_rise_refused'), value: count(r.refused) },
                        { label: t('chk_rise_usual'), value: count(r.usual) },
                        { label: t('chk_rise_people'), value: count(r.people) },
                    ]} />
                    <BarsByPart label={t('req_flagged_why')} parts={Object.entries(r.refusedBy).map(([reason, n]) => ({ key: reason, name: refusal(reason), value: n, amount: num(n) }))} />
                    <div className="ui-card-actions">
                        <p className="ui-card-note">{t('chk_rise_note')}</p>
                        <Button variant="primary" icon={CheckIcon} onClick={() => { void reviewRise(r) }} disabled={action.running} busy={action.is(`rise:${r.companyId}`)} aria-label={`${t('chk_rise_review')}: ${name}`}>{t('chk_rise_review')}</Button>
                    </div>
                </Card>
                <DataList
                    caption={`${t('chk_rise_by_person')}: ${name}`}
                    columns={refusedColumns(r)}
                    rows={shownPeople}
                    rowKey={p => p.userId}
                    card={p => (
                        <ListCard
                            title={personOf(p)}
                            status={<StatusBadge tone="problem">{`${t('chk_rise_attempts')} ${num(p.refused)}`}</StatusBadge>}
                            details={[
                                { icon: WarningIcon, text: whyRefused(p) },
                                ...(p.phone ? [{ icon: DeviceMobileIcon, text: phone(p) }] : []),
                                { icon: ClockIcon, text: <span>{t('chk_rise_last')} {lastOf(r, p)}</span> },
                            ]}
                        />
                    )}
                    footer={shownPeople.length < r.byPerson.length && (
                        <div className="ui-pager">
                            <span>{t('chk_rise_shown').replace('{n}', num(shownPeople.length)).replace('{total}', num(r.byPerson.length))}</span>
                            <Button variant="quiet" size="sm" onClick={() => setEveryone(all => [...all, r.companyId])}>{t('view_all')}</Button>
                        </div>
                    )}
                />
            </Fragment>
        )
    }

    let body: ReactNode
    if (!review) {
        body = error ? (
            <div className="ui-panel">
                <EmptyState icon={WarningCircleIcon} title={t('chk_load_failed')} detail={(error as SWRError).info?.error}
                    action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
            </div>
        ) : (
            <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
        )
    } else {
        const rises = review.rises ?? []
        body = <>
            {rises.length > 0 && <Section title={t('chk_rise')}>{rises.map(rise)}</Section>}
            <Section title={t('chk_queue')}>
                <p className="ui-hint">{t('chk_queue_hint')}</p>
                <DataList
                    caption={t('chk_queue')}
                    columns={waitingColumns}
                    rows={review.queue}
                    rowKey={w => w.id}
                    arrived={arrivals.arrived}
                    empty={<EmptyState icon={CheckCircleIcon} title={t('chk_queue_none')} />}
                    card={w => (
                        <ListCard
                            title={personOf(w)}
                            details={[
                                { icon: BuildingsIcon, text: company(companyNameIn(locale, { name: w.companyName, nameAr: w.companyNameAr })) },
                                { icon: ClockIcon, text: when(w) },
                                ...(place(w) ? [{ icon: MapPinIcon, text: place(w) }] : []),
                                ...(phone(w) ? [{ icon: DeviceMobileIcon, text: phone(w) }] : []),
                                { icon: WarningIcon, text: why(w) },
                                ...(where(w) ? [{ icon: MapPinIcon, text: where(w) }] : []),
                            ]}
                            foot={decisions(w)}
                        />
                    )}
                />
            </Section>
            <Section title={t('chk_integrity')}>
                <p className="ui-hint">{t('chk_integrity_hint').replace('{n}', num(review.days))}</p>
                <DataList
                    caption={t('chk_integrity')}
                    columns={countColumns}
                    rows={review.integrity}
                    rowKey={r => r.companyId}
                    // As its card above, until it's looked into.
                    tone={r => rises.some(x => x.companyId === r.companyId) ? 'problem' : undefined}
                    arrived={arrivals.arrived}
                    empty={<EmptyState icon={DeviceMobileIcon} title={t('chk_integrity_none')} />}
                    card={r => (
                        <ListCard
                            title={company(companyNameIn(locale, r))}
                            status={r.refused > 0 ? <StatusBadge tone="problem">{`${t('chk_refused')} ${num(r.refused)}`}</StatusBadge> : undefined}
                            details={[
                                { icon: DeviceMobileIcon, text: `${t('chk_checkins')} ${num(r.checkIns)}${t('list_separator')}${accepted(r)}` },
                                // The count, then why: "Flagged 9: 4 app not verified (testing), 3 outside the place".
                                { icon: WarningIcon, text: [`${t('chk_flagged')} ${num(r.flagged)}`, flaggedWhy(r)].filter(Boolean).join(': ') },
                                { icon: ProhibitIcon, text: [`${t('chk_refused')} ${num(r.refused)}`, refusedWhy(r)].filter(Boolean).join(': ') },
                            ]}
                        />
                    )}
                />
            </Section>
        </>
    }

    return (
        <Page>
            <PageHeader title={t('chk_title')} subtitle={t('chk_hint')} />
            {body}

            {/* Rejecting is the Super Admin's own, said to the lists as it starts. */}
            <ActionStarts.Provider value={arrivals.own}>
                {rejecting && (
                    <RejectRequest
                        key={rejecting.id}
                        request={{ id: rejecting.id, kind: 'flagged' }}
                        question={t('requests_flagged_reject_question').replace('{name}', personOf(rejecting))
                            .replace('{time}', punchTime(rejecting.at, locale)).replace('{date}', punchDay(rejecting.at, locale))}
                        placeholder={t('requests_flagged_reject_placeholder')}
                        done={t('chk_rejected_toast')}
                        onClose={() => setRejecting(null)}
                        onDecided={() => { setRejecting(null); arrivals.saved(); void mutate() }}
                    />
                )}
            </ActionStarts.Provider>
            {faceOf && <FlaggedFaceDialog punchId={faceOf.id} name={personOf(faceOf)} onClose={() => setFaceOf(null)} />}
        </Page>
    )
}
