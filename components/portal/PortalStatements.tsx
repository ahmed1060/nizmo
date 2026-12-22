'use client'

import { useEffect, useRef, useState } from 'react'
import { ChatIcon, PrinterIcon } from '@phosphor-icons/react/ssr'
import { Button, ButtonExternal, Card, DataList, ListCard, Page, PageHeader, StatusBadge, type Column } from '@/components/ui'
import { ContactWhatsApp } from '@/components/portal/ContactWhatsApp'
import { askingOf } from '@/components/portal/PortalHome'
import { StatementSheet } from '@/components/charges/ClientStatement'
import { useLanguage } from '@/context/LanguageContext'
import { formatDay } from '@/components/records/types'
import { nameIn } from '@/lib/names'
import type { PortalAccountant } from '@/lib/client-accountant'
import type { ClientMessages } from '@/lib/client-message-template'
import { statementPeriodLabel, type IssuedStatementRow, type Statement, type StatementView } from '@/lib/client-statement'

export function PortalStatements({ rows, client, person, accountant, messages, readOnly = false }: {
    rows: IssuedStatementRow[]
    client: string
    person: string
    accountant: PortalAccountant
    messages: ClientMessages
    readOnly?: boolean
}) {
    const { t, locale } = useLanguage()
    const [contact, setContact] = useState(false)
    const heading = t('portal_statements_approved')
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const number = (n: number) => n.toLocaleString(intl)
    const money = (n: number) => n.toLocaleString(intl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const reachable = accountant?.whatsappNumber && {
        name: nameIn(locale, { en: accountant.name, ar: accountant.nameAr }), whatsappNumber: accountant.whatsappNumber,
    }
    const actions = (row: IssuedStatementRow) => {
        const url = `/portal/statements/${encodeURIComponent(row.id)}`
        return <div className="ui-row-actions">
            <ButtonExternal size="sm" href={url}>{t('portal_statement_view')}</ButtonExternal>
            <ButtonExternal size="sm" variant="quiet" href={`${url}?print=1`}>{t('portal_statement_download')}</ButtonExternal>
        </div>
    }
    const columns: Column<IssuedStatementRow>[] = [
        { key: 'number', header: t('portal_statement_heading'), cell: row => t('portal_statement_number').replace('{n}', number(row.number)) },
        { key: 'period', header: t('doc_period'), cell: row => statementPeriodLabel(row, locale) },
        { key: 'type', header: t('portal_statement_kind'), cell: row => <StatusBadge tone="neutral">{t(row.withReceipts ? 'statement_with_receipts' : 'portal_statement_without_receipts')}</StatusBadge> },
        { key: 'date', header: t('portal_statement_approved_on'), cell: row => row.approvedOn && formatDay(row.approvedOn, locale) },
        { key: 'charged', header: t('statement_charged'), cell: row => money(row.totals.charged), align: 'end' },
        { key: 'due', header: t('statement_due'), cell: row => money(row.totals.stillDue), align: 'end' },
        { key: 'actions', header: t('portal_statement_more'), hideHeader: true, align: 'end', cell: actions },
    ]

    return (
        <Page>
            <PageHeader overline={client} title={t('portal_statements')} subtitle={t('portal_statements_intro')}
                action={reachable && <Button variant="primary" icon={ChatIcon} disabled={readOnly} aria-haspopup="dialog" onClick={() => setContact(true)}>{t('portal_contact_accountant')}</Button>} />
            <Card title={heading} subtitle={number(rows.length)}>
                <DataList caption={heading} columns={columns} rows={rows} rowKey={row => row.id} card={row => (
                    <ListCard title={t('portal_statement_number').replace('{n}', number(row.number))}
                        status={<StatusBadge tone="neutral">{t(row.withReceipts ? 'statement_with_receipts' : 'portal_statement_without_receipts')}</StatusBadge>}
                        note={columns.filter(column => ['period', 'date', 'charged', 'due'].includes(column.key)).map(column => (
                            <div className="ui-meta" key={column.key}>{column.header}: {column.cell(row)}</div>
                        ))}
                        foot={actions(row)} />
                )} />
            </Card>
            {reachable && !readOnly && <ContactWhatsApp open={contact} onClose={() => setContact(false)} accountant={reachable} client={client}
                {...askingOf(t, locale, messages, { person, client, asOf: null }, null)} />}
        </Page>
    )
}

export function PortalStatementCopy({ row, statement, view, printOnOpen }: {
    row: IssuedStatementRow
    statement: Statement
    view: StatementView
    printOnOpen: boolean
}) {
    const { t, locale } = useLanguage()
    const sheet = useRef<HTMLDivElement>(null)
    const started = useRef(false)
    const print = () => window.print()
    useEffect(() => {
        if (!printOnOpen) return
        let canceled = false
        const images = [...(sheet.current?.querySelectorAll('img') ?? [])]
        void Promise.allSettled(images.map(image => image.decode())).then(() => {
            if (canceled || started.current) return
            started.current = true
            window.print()
        })
        return () => { canceled = true }
    }, [printOnOpen])
    return (
        <Page>
            <PageHeader title={t('statement_title')} subtitle={t('portal_statement_print_heading')
                .replace('{n}', row.number.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))
                .replace('{date}', row.approvedOn ? formatDay(row.approvedOn, locale) : '')}
                action={<Button variant="primary" icon={PrinterIcon} onClick={print}>{t('doc_print')}</Button>} />
            <div ref={sheet}><StatementSheet statement={statement} withReceipts={row.withReceipts} view={view} portal /></div>
        </Page>
    )
}
