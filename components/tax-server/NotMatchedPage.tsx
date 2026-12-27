'use client'

import { useRef, useState } from 'react'
import useSWR from 'swr'
import { BuildingsIcon, CheckCircleIcon, HourglassIcon, IdentificationCardIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import AccessDenied from '@/components/AccessDenied'
import { Button, DataList, EmptyState, Field, ListCard, Page, PageHeader, SearchSelect, type Column } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { apiErrorText } from '@/lib/api-error-text'
import { clientName } from '@/lib/client-list'
import { clientPortalTabHref, notMatchedApi } from '@/lib/client-message-pages'
import { can } from '@/lib/permissions/can'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import type { StrangerClient } from '@/lib/tax-server/received'
import { useViewer } from '@/lib/useCan'

type Client = { id: string; name: string; nameAr: string | null }

/**
 * The clients the office's tax server sent whose tax number no client here
 * has (TAX_SERVER_PLAN.md): each matched to its client, which saves the
 * number there. For whoever may update tax positions; the Super Admin comes
 * from a company's settings, the company in the address.
 */
export default function NotMatchedPage({ companyId }: { companyId: string | null }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const viewer = useViewer()
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const scope = superAdmin ? companyId : null
    const allowed = !!viewer && (superAdmin ? !!companyId : can(viewer, 'tax.manage', { companyId: viewer.companyId }))
    const { data, error, isValidating, mutate } = useSWR<{ data: { sent: StrangerClient[]; clients: Client[] } }>(allowed ? notMatchedApi(scope) : null, fetcher)
    // The client picked for each number sent.
    const [picked, setPicked] = useState<Record<string, string>>({})
    const [saving, setSaving] = useState<string | null>(null)
    const inFlight = useRef(false)

    if (!allowed) return <AccessDenied />
    const failed = error as SWRError | undefined
    if (failed?.status === 401 || failed?.status === 403) return <AccessDenied />

    // Back to where the server is set up, for whoever may open that tab.
    const settings = superAdmin || can(viewer, 'tax.manage_server') || can(viewer, 'client_messages.manage')
    const header = (
        <PageHeader
            back={settings ? { href: clientPortalTabHref(companyId ?? '', superAdmin), label: t('settings_tab_client_portal') } : { href: '/dashboard/clients', label: t('clients') }}
            title={t('tax_match_title')} subtitle={t('tax_match_hint')}
        />
    )
    if (!data) {
        return (
            <Page>
                {header}
                {failed ? (
                    <div className="ui-panel">
                        <EmptyState icon={WarningCircleIcon} title={t('tax_match_load_failed')} detail={failed.info?.error}
                            action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                    </div>
                ) : (
                    <div className="ui-panel" role="status"><EmptyState icon={HourglassIcon} title={t('loading')} /></div>
                )}
            </Page>
        )
    }

    const { sent, clients } = data.data
    const match = async ({ taxNumber }: StrangerClient) => {
        if (inFlight.current) return
        inFlight.current = true
        setSaving(taxNumber)
        try {
            const res = await fetch(notMatchedApi(scope), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taxNumber, clientId: picked[taxNumber] }) })
            if (!res.ok) showToast(apiErrorText(await res.text(), t('error_generic')), 'error')
            else showToast(t('tax_match_done'), 'success')
            // Refused, the client may have changed since: what's here is read again either way.
            await mutate()
        } catch {
            showToast(t('error_generic'), 'error')
        } finally {
            inFlight.current = false
            setSaving(null)
        }
    }

    const options = [{ value: '', label: t('tax_match_pick') }, ...clients.map(c => ({ value: c.id, label: clientName(c, locale) }))]
    // One matched meanwhile is no longer there to pick.
    const pick = (row: StrangerClient) => (clients.some(c => c.id === picked[row.taxNumber]) ? picked[row.taxNumber] : '')
    const picker = (row: StrangerClient) => (
        <Field label={t('tax_match_pick_for').replace('{name}', row.name)} hideLabel>{p => (
            <SearchSelect {...p} icon={BuildingsIcon} value={pick(row)} options={options} disabled={saving === row.taxNumber}
                onValueChange={id => setPicked(all => ({ ...all, [row.taxNumber]: id }))} />
        )}</Field>
    )
    const button = (row: StrangerClient) => (
        <Button variant={pick(row) ? 'primary' : 'secondary'} size="sm" disabled={!pick(row) || (saving !== null && saving !== row.taxNumber)} busy={saving === row.taxNumber}
            aria-label={`${t('tax_server_match')}: ${row.name}`} onClick={() => { void match(row) }}>{t('tax_server_match')}</Button>
    )
    const number = (row: StrangerClient) => <bdi dir="ltr" className="ui-num">{row.taxNumber}</bdi>
    const columns: Column<StrangerClient>[] = [
        { key: 'name', header: t('tax_match_col_name'), cell: row => <strong className="ui-item-title"><bdi>{row.name}</bdi></strong> },
        { key: 'number', header: t('tax_match_col_number'), cell: number },
        { key: 'client', header: t('tax_match_col_client'), cell: picker },
        { key: 'match', header: t('tax_server_match'), hideHeader: true, align: 'end', cell: button },
    ]

    return (
        <Page>
            {header}
            {failed && <p className="ui-card-note" role="status">{t('ui_refresh_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>}
            <div className="ui-list-open">
                <DataList
                    caption={t('tax_match_title')}
                    columns={columns}
                    rows={sent}
                    rowKey={row => row.taxNumber}
                    card={row => (
                        <ListCard
                            title={<bdi>{row.name}</bdi>}
                            details={[{ icon: IdentificationCardIcon, text: number(row) }]}
                            foot={<>{picker(row)}{button(row)}</>}
                        />
                    )}
                    empty={<EmptyState icon={CheckCircleIcon} title={t('tax_match_none')} detail={t('tax_match_none_detail')} />}
                />
            </div>
            {sent.length > 0 && clients.length === 0 && <p className="ui-hint">{t('tax_match_no_clients')}</p>}
        </Page>
    )
}
