'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { CalendarBlankIcon, CheckCircleIcon, HourglassIcon, IdentificationCardIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import { formatDay } from '@/components/records/types'
import { Button, DataList, EmptyState, ListCard, Page, PageHeader, StatusBadge, type Column } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { clientName } from '@/lib/client-list'
import { clientPortalTabHref, taxRunApi } from '@/lib/client-message-pages'
import { countOf } from '@/lib/plural'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import type { RunProblem, RunState, UnfinishedClient } from '@/lib/tax-server/received'
import type { TranslationKey } from '@/lib/translations'
import { useViewer } from '@/lib/useCan'
import { useWhen } from '@/lib/useWhen'

/** A client and one thing the run didn't finish of it: the sections it was the same in, together. */
type Line = { client: UnfinishedClient; problem: RunProblem; sections: RunProblem['section'][] }

function linesOf(clients: UnfinishedClient[]): Line[] {
    return clients.flatMap(client => {
        const lines: Line[] = []
        for (const problem of client.problems) {
            const same = lines.find(line => line.problem.code === problem.code)
            if (same) same.sections.push(problem.section)
            else lines.push({ client, problem, sections: [problem.section] })
        }
        return lines
    })
}

const isClaim = (code: RunProblem['code']) => code.startsWith('CLAIM_')

/**
 * What the office's tax server didn't finish in its last run, client by
 * client, and what to do about each (TAX_SERVER_PLAN.md): opened from its row
 * on the Client portal tab. For the company's own people, on their settings,
 * and for the Super Admin, on the company's. Shown only to whoever may set
 * the server up: the server answers 404 to anyone else.
 */
export default function RunProblemsPage({ companyId }: { companyId?: string }) {
    const { t, locale } = useLanguage()
    const viewer = useViewer()
    const when = useWhen()
    const superAdmin = companyId !== undefined
    const allowed = superAdmin ? viewer?.role === 'SUPER_ADMIN' : !!viewer && viewer.role !== 'SUPER_ADMIN'
    const { data, error, isValidating, mutate } = useSWR<{ data: { run: RunState | null } }>(allowed ? taxRunApi(companyId ?? null) : null, fetcher)

    if (superAdmin && viewer?.role !== 'SUPER_ADMIN') return <AccessDenied superAdmins />
    if (!allowed) return <AccessDenied />
    const failed = error as SWRError | undefined
    if (failed?.status === 401 || failed?.status === 403 || failed?.status === 404) return <AccessDenied />

    const run = data?.data.run
    const header = (
        <PageHeader
            back={{ href: clientPortalTabHref(companyId ?? '', superAdmin), label: t('settings_tab_client_portal') }}
            title={t('tax_run_title')}
            subtitle={run?.unfinished.length
                ? t('tax_run_hint').replace('{when}', when(run.lastRunAt)).replace('{updated}', countOf(t, locale, run.updated, 'run_updated')).replace('{unfinished}', countOf(t, locale, run.unfinished.length, 'run_unfinished'))
                : t('tax_run_hint_none')}
        />
    )
    if (!data) {
        return (
            <Page>
                {header}
                {failed ? (
                    <div className="ui-panel">
                        <EmptyState icon={WarningCircleIcon} title={t('tax_run_load_failed')} detail={failed.info?.error}
                            action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                    </div>
                ) : (
                    <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )}
            </Page>
        )
    }

    // As it's typed into the portal: Latin digits, left to right.
    const number = (n: string) => <bdi dir="ltr" className="ui-num">{n}</bdi>
    const what = ({ problem }: Line): ReactNode => {
        if (!isClaim(problem.code)) return t(`tax_run_what_${problem.code}` as TranslationKey)
        if (!problem.claim) return t('tax_run_what_CLAIM_NO_NUMBER')
        const [before, after = ''] = t(`tax_run_what_${problem.code}` as TranslationKey).split('{number}')
        return <span>{before}{number(problem.claim)}{after}</span>
    }
    const toDo = ({ problem }: Line) => t(isClaim(problem.code) ? 'tax_run_do_CLAIM' : `tax_run_do_${problem.code}` as TranslationKey)
    const badges = ({ sections }: Line) => sections.map((section, i) => <span key={section}>{i > 0 && ' '}<StatusBadge tone="waiting">{t(`tax_section_${section}`)}</StatusBadge></span>)
    const client = ({ client: c }: Line) => <Link href={`/dashboard/clients/${c.id}`} prefetch={false} className="ui-item-link"><bdi>{clientName(c, locale)}</bdi></Link>
    const columns: Column<Line>[] = [
        { key: 'client', header: t('tax_run_col_client'), cell: line => <><div>{client(line)}</div><div className="ui-hint">{number(line.client.taxNumber)}</div></> },
        { key: 'what', header: t('tax_run_col_what'), cell: line => <><div>{badges(line)}</div><div>{what(line)}</div></> },
        { key: 'do', header: t('tax_run_col_do'), cell: toDo },
        { key: 'as_of', header: t('tax_run_col_as_of'), cell: line => line.client.asOf ? <span className="ui-nowrap">{formatDay(line.client.asOf, locale)}</span> : <span className="ui-hint">{t('tax_run_no_figures')}</span> },
    ]
    const lines = linesOf(run?.unfinished ?? [])

    return (
        <Page>
            {header}
            {failed && <p className="ui-card-note" role="status">{t('ui_refresh_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>}
            <DataList
                caption={t('tax_run_title')}
                columns={columns}
                rows={lines}
                rowKey={line => `${line.client.id}-${line.problem.code}`}
                card={line => (
                    <ListCard
                        title={client(line)}
                        status={<span>{badges(line)}</span>}
                        details={[
                            { icon: IdentificationCardIcon, text: number(line.client.taxNumber) },
                            { icon: WarningCircleIcon, text: what(line) },
                            { icon: CheckCircleIcon, text: toDo(line) },
                            { icon: CalendarBlankIcon, text: line.client.asOf ? t('tax_run_showing').replace('{date}', formatDay(line.client.asOf, locale)) : t('tax_run_no_figures') },
                        ]}
                    />
                )}
                empty={<EmptyState icon={run ? CheckCircleIcon : HourglassIcon} title={t(run ? 'tax_run_none' : 'tax_run_never')} detail={t(run ? 'tax_run_none_detail' : 'tax_run_never_detail')} />}
            />
            {lines.length > 0 && <p className="ui-hint">{t('tax_run_foot')}</p>}
        </Page>
    )
}
