'use client'

import { useState } from 'react'
import { ChatIcon, EnvelopeSimpleIcon } from '@phosphor-icons/react/ssr'
import { Button, EmptyState, FilterPills, Page, PageHeader, Pager, StatusBadge } from '@/components/ui'
import { ContactWhatsApp } from '@/components/portal/ContactWhatsApp'
import { askingOf } from '@/components/portal/PortalHome'
import { useListAddress } from '@/components/filters/useListAddress'
import { formatDay } from '@/components/records/types'
import { LetterNumber, NoticeKindBadge, NoticeText } from '@/components/tax/NoticeParts'
import { useLanguage } from '@/context/LanguageContext'
import { nameIn } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { noticeKind, PORTAL_NOTICES_PAGE, PORTAL_TAX_NOTICES, type NoticeKind, type PortalTaxNotices as Notices } from '@/lib/tax-notices'
import type { PortalAccountant } from '@/lib/client-accountant'
import type { ClientMessages } from '@/lib/client-message-template'

/**
 * From the Tax Authority, in the client's own portal (TAX_SERVER_PLAN.md §5;
 * DESIGN.md §5.5): the letters, alerts and notifications shown to them, the
 * newest first, with a filter. A letter is a line, never its file, so what's
 * under the list says who to ask for a copy.
 */
export function PortalTaxNotices({ list, kind, page, client: clientEn, clientAr, person, accountant, messages, readOnly = false }: {
    list: Notices
    /** The kind and page the server listed. */
    kind: NoticeKind | null
    page: number
    client: string
    clientAr?: string | null
    person: string
    accountant: PortalAccountant
    messages: ClientMessages
    readOnly?: boolean
}) {
    const { t, locale } = useLanguage()
    const { picked, go } = useListAddress(PORTAL_TAX_NOTICES)
    const [contact, setContact] = useState(false)
    const client = nameIn(locale, { en: clientEn, ar: clientAr })
    const accountantName = accountant ? nameIn(locale, { en: accountant.name, ar: accountant.nameAr }) : null
    const reachable = accountantName && accountant?.whatsappNumber
        ? { name: accountantName, whatsappNumber: accountant.whatsappNumber }
        : null
    const pageCount = Math.ceil(list.total / PORTAL_NOTICES_PAGE)

    return (
        <Page>
            <PageHeader overline={client} title={t('tax_from_authority')}
                subtitle={<>{t('portal_tax_notices_hint')}{list.updatedOn && <> {t('portal_tax_notices_updated').replace('{date}', formatDay(list.updatedOn, locale))}</>}</>}
                action={reachable && <Button variant="primary" icon={ChatIcon} disabled={readOnly} aria-haspopup="dialog" onClick={() => setContact(true)}>{t('portal_contact_accountant')}</Button>} />
            <FilterPills<NoticeKind | ''> label={t('tax_notices_filter')} value={noticeKind(picked.get('kind')) ?? ''} onChange={value => go({ kind: value })} items={[
                { value: '', label: t('tax_notices_all') },
                { value: 'LETTERS', label: t('tax_section_LETTERS') },
                { value: 'ALERTS', label: t('tax_section_ALERTS') },
                { value: 'BELL', label: t('tax_notices_BELL') },
            ]} />
            <div className="ui-panel">
                {list.notices.length === 0
                    ? <EmptyState icon={EnvelopeSimpleIcon} title={t(kind ? `tax_notices_none_${kind}` : 'tax_notices_none')} />
                    : <ul className="ui-rows" aria-label={t('tax_from_authority')}>
                        {list.notices.map(n => (
                            <li key={n.id}>
                                <div className="ui-row">
                                    <div className="ui-row-main">
                                        <div className="ui-badge-row"><NoticeKindBadge kind={n.kind} />{n.isNew && <StatusBadge tone="good">{t('tax_notice_new')}</StatusBadge>}</div>
                                        <div className="ui-item-title"><bdi>{n.title}</bdi></div>
                                        {n.number && <LetterNumber number={n.number} />}
                                        {n.text && n.text !== n.title && <NoticeText text={n.text} />}
                                    </div>
                                    {n.day && <div className="ui-row-end"><span className="ui-hint ui-nowrap">{formatDay(n.day, locale)}</span></div>}
                                </div>
                            </li>
                        ))}
                    </ul>}
                {pageCount > 1 && <Pager page={page} pageCount={pageCount} onPage={next => go({ page: String(next) })} summary={countOf(t, locale, list.total, 'tax_notices')} />}
            </div>
            {list.notices.some(n => n.kind === 'LETTERS') && <p className="ui-hint">{t('portal_tax_notices_copy')}</p>}
            {reachable && !readOnly && <ContactWhatsApp open={contact} onClose={() => setContact(false)} accountant={reachable} client={client}
                {...askingOf(t, locale, messages, { person, client, asOf: null }, null)} />}
        </Page>
    )
}
