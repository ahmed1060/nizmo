'use client'

import { Fragment, type ReactNode } from 'react'
import useSWR from 'swr'
import { DownloadSimpleIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, ButtonDownload, Dialog, EmptyState, Row, Rows } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { personName } from '@/lib/names'
import { monthLabel } from '@/lib/owners'
import { REFUSED_KEPT_DAYS, whyRefused, type RefusedList, type RefusedScan } from '@/lib/attendance/refused-scans'

/**
 * The scans refused from an office's agent (ATTENDANCE_PLAN.md §17.15), opened
 * from the count beside what it has waiting to send: each as a row, whose it
 * is, when and on which terminal, with why under it. The damaged records
 * nobody can be named for are one line above them: how many, when they came
 * and what's wrong with them, with their file to download. It changes
 * nothing: a scan that's an employee's is added on the Attendance page.
 */
export function RefusedScansDialog({ agentId, name, onClose }: { agentId: string; name: string; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const { data, error, isValidating, mutate } = useSWR<{ data: RefusedList }>(`/api/attendance/agents/${agentId}/refused`, fetcher, { refreshInterval: 60_000 })
    const list = data?.data
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const number = (n: number) => n.toLocaleString(intl)
    // The terminal's own wall clock, as it came: no zone to move it to.
    const when = (at: string) => new Date(`${at}Z`).toLocaleString(intl, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })

    /** A sentence with an employee or serial number in it, kept as it came and in one piece. */
    const withCode = (sentence: string, code: string): ReactNode => {
        const [before, after] = sentence.split('{code}')
        return <>{before}<bdi translate="no">{code}</bdi>{after}</>
    }
    const title = (s: RefusedScan): ReactNode => (s.person ? <bdi>{personName(s.person, locale)}</bdi> : withCode(t('att_refused_number'), s.number ?? ''))
    // When something reached Nizmo is a moment: in the reader's own zone, as the card's other times are.
    const came = (iso: string) => new Date(iso).toLocaleString(intl, { dateStyle: 'medium', timeStyle: 'short' })
    const damaged = (d: NonNullable<RefusedList['damaged']>): ReactNode => {
        const from = came(d.from), to = came(d.to)
        const faults = ([['number', d.number], ['time', d.time], ['other', d.other]] as const).filter(([, n]) => n > 0)
        return (
            <Row
                title={t('att_refused_damaged').replace('{n}', number(d.number + d.time + d.other))}
                detail={t(from === to ? 'att_refused_damaged_on' : 'att_refused_damaged_between').replace('{from}', from).replace('{to}', to)}
                note={faults.map(([fault, n]) => t(`att_refused_damaged_${fault}`).replace('{n}', number(n))).join(t('list_separator'))}
                end={<ButtonDownload size="sm" icon={DownloadSimpleIcon} href={`/api/attendance/agents/${agentId}/refused/damaged?locale=${locale}`}>{t('att_refused_download')}</ButtonDownload>}
            />
        )
    }
    const facts = (s: RefusedScan): ReactNode => {
        const items = [
            s.person && s.number && withCode(t('att_refused_number'), s.number),
            s.at ? when(s.at) : t('att_refused_no_time'),
            s.terminal ?? (s.serialNumber && withCode(t('att_refused_terminal'), s.serialNumber)),
        ].filter(Boolean)
        // One piece: a row's detail sets its pieces apart, which would split the line around its commas.
        return <span>{items.map((x, i) => <Fragment key={i}>{i > 0 && t('list_separator')}<bdi>{x}</bdi></Fragment>)}</span>
    }

    return (
        <Dialog open onClose={onClose} closable className="ui-refused-dialog"
            title={<>{t('att_refused_title')}<span className="ui-reports-period"><bdi>{name}</bdi></span></>}>
            <p>{t('att_refused_intro').replace('{n}', number(REFUSED_KEPT_DAYS))}</p>
            {!list ? (
                error
                    ? <EmptyState icon={WarningCircleIcon} title={t('att_refused_failed')} detail={(error as SWRError).info?.error}
                        action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                    : <p role="status">{t('loading')}</p>
            ) : list.scans.length === 0 && !list.damaged ? <p role="status">{t('att_refused_none')}</p> : <>
                {list.total > list.scans.length && <p>{t('att_refused_latest').replace('{n}', number(list.scans.length)).replace('{total}', number(list.total))}</p>}
                <div className="ui-refused-list" role="region" aria-label={t('att_refused_title')} tabIndex={0}>
                    <Rows label={t('att_refused_title')}>
                        {list.damaged && damaged(list.damaged)}
                        {list.scans.map(s => (
                            <Row key={s.id} title={title(s)} detail={facts(s)}
                                note={t(whyRefused(s)).replace('{month}', s.month ? monthLabel(s.month, locale) : '')} />
                        ))}
                    </Rows>
                </div>
            </>}
        </Dialog>
    )
}
