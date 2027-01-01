'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { CheckMark, Details, Dialog, StatusBadge, type CheckTone, type StatusTone } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { googleMapsLink } from '@/lib/attendance/geo'
import { companyNameIn } from '@/lib/company-name'
import { personName } from '@/lib/names'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { checkState, LEAST_ACCURACY_METERS, type CheckState, type ListedLocation, type LocationCheck } from '@/lib/task-location-flags'
import type { TranslationKey } from '@/lib/translations'

/** What a check found, in its words: each says its own fine and flagged, and the rest say why there's neither. */
const WORDS: Record<LocationCheck, { FINE: TranslationKey; FLAGGED: TranslationKey }> = {
    repeated: { FINE: 'tloc_repeated_fine', FLAGGED: 'tloc_repeated_flagged' },
    accuracy: { FINE: 'tloc_accuracy_fine', FLAGGED: 'tloc_accuracy_flagged' },
    vpn: { FINE: 'tloc_vpn_fine', FLAGGED: 'tloc_vpn_flagged' },
    simulated: { FINE: 'tloc_simulated_fine', FLAGGED: 'tloc_simulated_flagged' },
    app: { FINE: 'tloc_app_fine', FLAGGED: 'tloc_app_flagged' },
}
const NEITHER: Record<Exclude<CheckState, 'FINE' | 'FLAGGED'>, TranslationKey> = { NOT_FOR_IT: 'tloc_not_for_it', FAILED: 'tloc_failed', NO_DATA: 'tloc_mark_no_data' }
const toneOf = (state: CheckState): CheckTone => state === 'FINE' ? 'good' : state === 'FLAGGED' ? 'problem' : 'neutral'

/** Why the app wasn't vouched for, for the reasons worth telling apart; the rest say the proof didn't match. */
const REASONS: Record<string, TranslationKey> = {
    OFF: 'tloc_reason_off', WAITING: 'tloc_reason_waiting', UNAVAILABLE: 'tloc_reason_unavailable', NOT_CONFIGURED: 'tloc_reason_not_configured',
    MISSING: 'tloc_reason_missing', NO_ATTESTED_KEY: 'tloc_reason_no_key', APP_NOT_RECOGNIZED: 'tloc_reason_app', DEVICE_NOT_TRUSTED: 'tloc_reason_device',
}

/** The place's check, as it's called on its task's page. */
const VERDICTS: Record<string, { tone: StatusTone; label: TranslationKey }> = {
    CORRECT: { tone: 'good', label: 'verified_correct_title' },
    WRONG: { tone: 'problem', label: 'verified_wrong_title' },
    UNVERIFIED: { tone: 'waiting', label: 'verified_unclear_title' },
}

/** How a location and its checks are written, for its row and its detail alike. */
export function useLocationWords() {
    const { t, locale } = useLanguage()
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    // Under a metre, as many places as it takes to say how far under.
    const metres = (n: number, whole = false) => t('tloc_metres').replace('{n}', n.toLocaleString(intl, Math.abs(n) < 1 && n !== 0 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: whole ? 0 : 2 }))
    // In Cairo's time, as the list's days are: in the reader's own, a day it showed wasn't the day that found it (Codex on PR 679).
    const day = (iso: string) => new Intl.DateTimeFormat(intl, { dateStyle: 'long', timeZone: DEFAULT_TIME_ZONE }).format(new Date(iso))
    const clock = (iso: string) => new Intl.DateTimeFormat(intl, { timeStyle: 'short', timeZone: DEFAULT_TIME_ZONE }).format(new Date(iso))
    const mark = (check: LocationCheck, l: ListedLocation) => {
        const state = checkState(check, l)
        // The accuracy says itself how good it is.
        const words = check === 'accuracy' && l.accuracyMeters !== null ? <span className="ui-nowrap">{metres(l.accuracyMeters, true)}</span>
            : t(state === 'FINE' || state === 'FLAGGED' ? WORDS[check][state] : NEITHER[state])
        return <CheckMark tone={toneOf(state)}>{words}</CheckMark>
    }
    return { intl, metres, day, clock, mark }
}

/** Left to right in both languages, and never translated: numbers, an address, a name as it's given. */
const plain = (words: string) => <bdi dir="ltr" translate="no">{words}</bdi>

/**
 * One location sent from a task, and what each check says of it
 * (LATER_CHANGES_PLAN.md §7.83): the Super Admin's, opened from its row.
 */
export default function TaskLocationDetails({ location: l, onClose }: { location: ListedLocation | null; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const { intl, metres, day, clock, mark } = useLocationWords()
    if (!l) return null

    const at = (iso: string) => `${day(iso)}${t('list_separator')}${clock(iso)}`
    const point = l.latitude !== null && l.longitude !== null ? `${l.latitude}, ${l.longitude}` : null
    const verdict = l.verdict ? VERDICTS[l.verdict] : undefined
    const meters = l.findings?.meters ?? null
    const distance = meters === null ? null : t('req_flagged_distance').replace('{n}', meters.toLocaleString(intl))
    const network = l.findings?.network && !('failed' in l.findings.network) ? l.findings.network : null
    const country = (code: string) => {
        try {
            return new Intl.DisplayNames(intl, { type: 'region' }).of(code) ?? code
        } catch {
            return code
        }
    }
    const taskLink = (task: { id: string; title: string }) => <Link href={`/dashboard/tasks/${task.id}`} prefetch={false}><bdi>{task.title}</bdi></Link>

    const check = (title: TranslationKey, shown: ReactNode, body?: ReactNode) => (
        <section className="ui-location-check">
            <div className="ui-location-check-head"><h3 className="ui-subsection-title">{t(title)}</h3>{shown}</div>
            {body}
        </section>
    )
    // Of the phone and its app: a browser has neither.
    const phoneOnly = (which: 'simulated' | 'app') => l.platform ? mark(which, l) : <CheckMark tone="neutral">{t('tloc_not_for_browser')}</CheckMark>
    const reading = (title: TranslationKey, when: string, task: { id: string; title: string } | null) => (
        <li>
            <div className="ui-row"><span className="ui-row-main">
                <span className="ui-item-title">{t(title)}</span>
                <span className="ui-item-detail"><span>{at(when)}{task && <>{t('list_separator')}<bdi>{task.title}</bdi></>}</span></span>
                <span className="ui-location-numbers">{point && plain(point)}{l.accuracyMeters !== null && <span>{metres(l.accuracyMeters)}</span>}</span>
            </span></div>
        </li>
    )

    return (
        <Dialog open onClose={onClose} title={t('tloc_details')} closable className="ui-location-dialog">
            <Details items={[
                { label: t('tloc_employee'), value: personName(l.user, locale) },
                { label: t('company_label'), value: <bdi>{companyNameIn(locale, l.company)}</bdi> },
                { label: t('tloc_task'), value: taskLink(l.task) },
                { label: t('tloc_time'), value: at(l.sentAt) },
                {
                    label: t('tloc_place'),
                    value: <>
                        {l.place ? <bdi>{l.place}</bdi> : point ? plain(point) : t('tloc_mark_no_data')}
                        {l.latitude !== null && l.longitude !== null && <span className="ui-detail-note"><a href={googleMapsLink(l.latitude, l.longitude)} target="_blank" rel="noopener noreferrer">{t('requests_flagged_map')}</a></span>}
                    </>,
                },
                {
                    label: t('tloc_source'),
                    value: l.platform ? <>{t('tloc_source_app')}<span className="ui-detail-note">{l.findings?.phone ? plain(l.findings.phone) : t(l.platform === 'IOS' ? 'audit_value_IOS' : 'audit_value_ANDROID')}</span></> : t('tloc_source_browser'),
                },
                ...(verdict || distance ? [{
                    label: t('tloc_verdict'),
                    value: <>{verdict && <StatusBadge tone={verdict.tone}>{t(verdict.label)}</StatusBadge>}{distance && <span className="ui-detail-note">{distance}</span>}</>,
                }] : []),
            ]} />
            {check('tloc_check_repeated', mark('repeated', l), l.repeats ? <>
                <p>{t('tloc_repeated_body')}</p>
                <ul className="ui-rows ui-location-readings" aria-label={t('tloc_check_repeated')}>
                    {reading('tloc_this_one', l.sentAt, l.task)}
                    {reading('tloc_earlier_one', l.repeats.at, l.repeats.task)}
                </ul>
            </> : point && <span className="ui-location-numbers">{plain(point)}</span>)}
            {check('tloc_check_accuracy', <CheckMark tone={toneOf(checkState('accuracy', l))}>{t(l.accuracyMeters === null ? 'tloc_mark_no_data' : checkState('accuracy', l) === 'FLAGGED' ? 'tloc_accuracy_flagged' : 'tloc_accuracy_fine')}</CheckMark>,
                l.accuracyMeters !== null && <Details items={[
                    { label: t('tloc_accuracy_read'), value: metres(l.accuracyMeters) },
                    { label: t('tloc_accuracy_least'), value: t('tloc_accuracy_least_value').replace('{n}', LEAST_ACCURACY_METERS.toLocaleString(intl)) },
                ]} />)}
            {check('tloc_check_vpn', mark('vpn', l), l.ip && <Details items={[
                { label: t('requests_flagged_ip'), value: plain(l.ip) },
                ...(network?.provider ? [{ label: t('tloc_network_provider'), value: plain(network.provider) }] : []),
                ...(network?.country ? [{ label: t('tloc_network_country'), value: country(network.country) }] : []),
                ...(network?.service ? [{ label: t('tloc_network_service'), value: plain(network.service) }] : []),
            ]} />)}
            {check('tloc_check_simulated', phoneOnly('simulated'), l.platform && l.mocked && <p>{t('tloc_simulated_body')}</p>)}
            {check('tloc_check_app', phoneOnly('app'), l.platform && l.proofReason && <Details items={[
                { label: t('tloc_app_why'), value: t(REASONS[l.proofReason] ?? 'tloc_reason_mismatch') },
            ]} />)}
        </Dialog>
    )
}
