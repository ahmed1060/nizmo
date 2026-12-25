'use client'

import useSWR from 'swr'
import { HourglassIcon, PrinterIcon } from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import { GuideStepList, Line, Sentence } from '@/components/TerminalSetupGuide'
import { Button, Choice, EmptyState, Page, PageHeader } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { COMMAND_SHELLS, SHELL_NAMES, type CommandShell } from '@/lib/attendance/setup-guide'
import { useGuideShell } from '@/lib/attendance/guide-shell'
import { clientPortalTabHref, taxServerApi } from '@/lib/client-message-pages'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { SAMPLE_LOGIN, taxSetupGuide } from '@/lib/tax-server/setup-guide'
import { useViewer } from '@/lib/useCan'
import { useHydrated } from '@/lib/useHydrated'

/**
 * How to set up the office's tax server (TAX_SERVER_PLAN.md §2; DESIGN.md
 * §5.5, A guide's page), as the approved mockup draws it: the fingerprint
 * terminals' guide (TerminalGuidePage) with nothing to pick but the program
 * the commands are typed in, kept in the same place in the browser. It
 * changes nothing.
 *
 * For whoever may set the server up: the server answers anyone else 404, and
 * the page then refuses them. Should it only fail to answer, the steps are
 * still here, as they need nothing from it.
 */
export default function TaxServerGuidePage({ companyId }: { companyId?: string }) {
    const { t } = useLanguage()
    const viewer = useViewer()
    const superAdmin = companyId !== undefined
    const allowed = superAdmin ? viewer?.role === 'SUPER_ADMIN' : !!viewer && viewer.role !== 'SUPER_ADMIN'
    const { data, error } = useSWR(allowed ? taxServerApi(companyId ?? null) : null, fetcher)
    const [shell, setShell] = useGuideShell()

    if (superAdmin && viewer?.role !== 'SUPER_ADMIN') return <AccessDenied superAdmins />
    if (!allowed) return <AccessDenied />
    const status = (error as SWRError | undefined)?.status
    if (status === 401 || status === 403 || status === 404) return <AccessDenied />

    return (
        <Page>
            <PageHeader
                back={{ href: clientPortalTabHref(companyId ?? '', superAdmin), label: t('tax_server_title') }}
                title={t('tax_guide_button')}
                subtitle={t('tax_guide_subtitle')}
                action={<Button icon={PrinterIcon} onClick={() => window.print()} data-works-offline>{t('doc_print')}</Button>}
            />
            {!data && !error ? (
                <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
            ) : <>
                <div className="ui-panel ui-card ui-guide-picks">
                    <Choice legend={t('att_guide_shell')} name="shell" value={shell} onChange={setShell}
                        options={COMMAND_SHELLS.map(s => ({ value: s, label: <span translate="no">{SHELL_NAMES[s]}</span> }))} />
                    <p className="ui-hint"><Sentence text={t(`tax_guide_shell_${shell}_hint`)} /></p>
                </div>
                <TaxGuideSteps superAdmin={superAdmin} server={window.location.origin} shell={shell} />
            </>}
        </Page>
    )
}

/** The steps, the only part of the page that prints, under a line paper alone shows. */
export function TaxGuideSteps({ superAdmin, server, shell }: { superAdmin: boolean; server: string; shell: CommandShell }) {
    const { t, locale } = useLanguage()
    const hydrated = useHydrated()
    const today = hydrated ? new Date().toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
    const [before, after] = t('tax_guide_printed').replace('{date}', today).split('{program}')
    return (
        <div className="print-document ui-guide-page">
            <div className="ui-doc-print-only">
                <p className="ui-guide-print-title">{t('tax_guide_button')}</p>
                <p>{before}<span translate="no">{SHELL_NAMES[shell]}</span>{after}</p>
            </div>
            <GuideStepList steps={taxSetupGuide({ superAdmin, server, shell })}
                line={l => <Line key={l.text} line={l} shell={shell}>{l.logins && <LoginsFile />}</Line>} />
        </div>
    )
}

/** What the Excel file looks like, with a made-up client. */
function LoginsFile() {
    const { t } = useLanguage()
    return (
        <div className="ui-guide-table">
            <table className="ui-table">
                <thead><tr>
                    <th scope="col">{t('client_tax_number')}</th>
                    <th scope="col">{t('tax_guide_username')}</th>
                    <th scope="col">{t('tax_guide_password')}</th>
                </tr></thead>
                <tbody><tr>
                    <td><bdi dir="ltr" translate="no">{SAMPLE_LOGIN.taxNumber}</bdi></td>
                    <td><bdi dir="ltr" translate="no">{SAMPLE_LOGIN.username}</bdi></td>
                    <td><span aria-hidden="true">••••••••</span></td>
                </tr></tbody>
            </table>
        </div>
    )
}
