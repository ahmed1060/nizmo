'use client'

import { useEffect, useState } from 'react'
import { ChatIcon, FolderIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import { Button, Card, EmptyState, FileChip, Icon, Page, PageHeader, StatusBadge } from '@/components/ui'
import { ContactWhatsApp } from '@/components/portal/ContactWhatsApp'
import { askingOf } from '@/components/portal/PortalHome'
import { formatDay } from '@/components/records/types'
import { useLanguage } from '@/context/LanguageContext'
import { nameIn } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { documentSectionAnchor, type PortalDocumentSection } from '@/lib/portal-document'
import type { PortalAccountant } from '@/lib/client-accountant'
import type { ClientMessages } from '@/lib/client-message-template'

export function PortalDocuments({ sections, focusSection, client: clientEn, clientAr, person, accountant, messages, readOnly = false }: {
    sections: PortalDocumentSection[]
    focusSection?: string
    client: string
    /** Its name in Arabic, where it has one, for the page's language. */
    clientAr?: string | null
    person: string
    accountant: PortalAccountant
    messages: ClientMessages
    readOnly?: boolean
}) {
    const { t, locale } = useLanguage()
    const client = nameIn(locale, { en: clientEn, ar: clientAr })
    const [contact, setContact] = useState(false)
    useEffect(() => {
        if (focusSection) document.getElementById(documentSectionAnchor(focusSection))?.scrollIntoView()
    }, [focusSection])
    const accountantName = accountant ? nameIn(locale, { en: accountant.name, ar: accountant.nameAr }) : null
    const reachable = accountantName && accountant?.whatsappNumber
        ? { name: accountantName, whatsappNumber: accountant.whatsappNumber }
        : null

    return (
        <Page>
            <PageHeader overline={client} title={t('portal_documents')}
                subtitle={accountantName && t('portal_documents_accountant').replace('{name}', () => accountantName)}
                action={reachable && <Button variant="primary" icon={ChatIcon} disabled={readOnly} aria-haspopup="dialog" onClick={() => setContact(true)}>{t('portal_contact_accountant')}</Button>} />
            {sections.length === 0 && <Card><EmptyState icon={FolderIcon} title={t('portal_documents_empty')} /></Card>}
            {sections.map(section => (
                <div id={documentSectionAnchor(section.id)} key={section.id} className="ui-portal-document-section">
                    <Card title={<bdi>{section.title}</bdi>} subtitle={section.records.length > 0 ? countOf(t, locale, section.records.length, 'records') : t('records_none')}>
                        {section.records.length > 0 && <ul className="ui-rows ui-rows-flush" aria-label={section.title}>
                            {section.records.map(record => (
                                <li key={record.id}>
                                    <div className="ui-row">
                                        <div className="ui-row-main">
                                            <div className="ui-item-title ui-prose"><bdi>{record.content}</bdi></div>
                                            <div className="ui-item-detail">{record.expires
                                                ? t('portal_document_expires_on').replace('{date}', formatDay(record.expires, locale))
                                                : t('portal_document_no_expiry')}</div>
                                            {record.files.length > 0 && <div className="ui-files ui-document-files">
                                                {record.files.map(file => <FileChip key={file.href} href={file.href} name={file.name} />)}
                                            </div>}
                                        </div>
                                        <div className="ui-row-end">
                                            {record.awaitingIssue && <StatusBadge tone="waiting">{t('portal_document_renewal')}</StatusBadge>}
                                            {record.expiry === 'expired' && <StatusBadge tone="problem"><Icon icon={WarningCircleIcon} size={16} />{t('portal_document_expired')}</StatusBadge>}
                                            {record.expiry === 'soon' && <StatusBadge tone="waiting">{t('portal_document_soon')}</StatusBadge>}
                                        </div>
                                    </div>
                                </li>
                            ))}
                        </ul>}
                    </Card>
                </div>
            ))}
            {reachable && !readOnly && <ContactWhatsApp open={contact} onClose={() => setContact(false)} accountant={reachable} client={client}
                {...askingOf(t, locale, messages, { person, client, asOf: null }, null)} />}
        </Page>
    )
}
