'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button, Card, DataList, ListCard, Dialog, Field, Pager, RowMenu, StatusBadge, TextArea, usePaged, type Column } from '@/components/ui'
import { formatDay } from '@/components/records/types'
import { statementPeriodLabel, type StaffStatementRow, type StatementDecision } from '@/lib/client-statement'
import { CLIENT_PAGE_LIMIT } from '@/lib/client-list'
import { nameIn } from '@/lib/names'
import { countOf } from '@/lib/plural'
import { apiErrorText } from '@/lib/api-error-text'
import { fetcher } from '@/lib/swr-fetcher'
import { useBusyAction } from '@/lib/useBusyAction'
import { EXPENSE_REASON_MAX } from '@/lib/expenses'

const labels = {
    approve: 'portal_statement_approve',
    unapprove: 'portal_statement_unapprove',
    delete: 'portal_statement_delete',
} as const
const confirmations = {
    approve: 'portal_statement_approve_confirm',
    unapprove: 'portal_statement_unapprove_confirm',
    delete: 'portal_statement_delete_confirm',
} as const

export function IssuedStatements({ clientId, onView, onDelete, enabled }: {
    clientId: string
    enabled?: boolean
    onView: (id: string) => void
    onDelete: (id: string) => void
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const busy = useBusyAction()
    const [confirm, setConfirm] = useState<{ row: StaffStatementRow; decision: StatementDecision } | null>(null)
    const [reason, setReason] = useState('')
    const { data, error, mutate } = useSWR<{ data: { client: { name: string; nameAr: string | null }; rows: StaffStatementRow[] } | null }>(`/api/charges/statement/issued?clientId=${encodeURIComponent(clientId)}`, fetcher)
    const rows = data?.data?.rows ?? []
    // 5 at a time, as the client's own page has its lists: how many there are is in the card's heading.
    const paged = usePaged(rows, CLIENT_PAGE_LIMIT, 'statements.page')
    const client = data?.data?.client
    const intl = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const number = (row: StaffStatementRow) => row.number.toLocaleString(intl)
    const title = (row: StaffStatementRow) => t('portal_statement_number').replace('{n}', number(row))
    const receiptLabel = (row: StaffStatementRow) => t(row.withReceipts ? 'statement_with_receipts' : 'portal_statement_without_receipts')
    const pick = (row: StaffStatementRow, decision: StatementDecision) => {
        setReason('')
        setConfirm({ row, decision })
    }
    const actions = (row: StaffStatementRow) => {
        const items = [
            ...(row.canUnapprove ? [{ key: 'unapprove', label: t(labels.unapprove), onSelect: () => pick(row, 'unapprove') }] : []),
            ...(row.canDelete ? [{ key: 'delete', label: t(labels.delete), danger: true, onSelect: () => pick(row, 'delete') }] : []),
        ]
        return <div className="ui-row-actions">
            <Button size="sm" onClick={() => onView(row.id)}>{t('portal_statement_view_staff')}</Button>
            {row.canApprove && <Button size="sm" variant="primary" onClick={() => pick(row, 'approve')}>{t(labels.approve)}</Button>}
            {items.length > 0 && <RowMenu label={t('ui_more_actions_for').replace('{name}', title(row))} tooltip={t('portal_statement_more')} items={items} />}
        </div>
    }
    const issuer = (row: StaffStatementRow) => row.issuer ? <bdi>{nameIn(locale, { en: row.issuer.name, ar: row.issuer.nameAr })}</bdi> : t('portal_statement_unknown_issuer')
    const state = (row: StaffStatementRow) => <StatusBadge tone={row.approvedOn ? 'good' : 'waiting'}>{t(row.approvedOn ? 'portal_statement_approved' : 'portal_statement_waiting')}</StatusBadge>
    // A phone's card, each on a line of its own with its name.
    const lines = (row: StaffStatementRow) => [
        { key: 'period', name: t('doc_period'), value: statementPeriodLabel(row, locale) },
        { key: 'type', name: t('portal_statement_kind'), value: receiptLabel(row) },
        { key: 'issued', name: t('statement_issued_on'), value: formatDay(row.issuedOn, locale) },
        { key: 'issuer', name: t('portal_statement_issuer'), value: issuer(row) },
        ...(row.approvedOn ? [{ key: 'approved', name: t('portal_statement_approved_on'), value: formatDay(row.approvedOn, locale) }] : []),
    ]
    // Who issued it is under the day it was, and the day it was approved under its status, so the table fits beside the side bar.
    const columns: Column<StaffStatementRow>[] = [
        { key: 'number', header: t('portal_statement_heading'), cell: row => <span className="ui-nowrap">{title(row)}</span> },
        { key: 'period', header: t('doc_period'), cell: row => <span className="ui-nowrap">{statementPeriodLabel(row, locale)}</span> },
        { key: 'type', header: t('portal_statement_kind'), cell: row => <StatusBadge tone="neutral">{receiptLabel(row)}</StatusBadge> },
        { key: 'issued', header: t('statement_issued_on'), cell: row => <><span className="ui-nowrap">{formatDay(row.issuedOn, locale)}</span><div className="ui-item-detail">{issuer(row)}</div></> },
        { key: 'state', header: t('charges_col_status'), cell: row => <>{state(row)}{row.approvedOn && <div className="ui-item-detail ui-nowrap">{formatDay(row.approvedOn, locale)}</div>}</> },
        { key: 'actions', header: t('portal_statement_more'), hideHeader: true, align: 'end', cell: actions },
    ]
    const submit = () => {
        if (!confirm) return
        const { row, decision } = confirm
        void busy.run(decision, async () => {
            try {
                const response = await fetch('/api/charges/statement/issued', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ clientId, id: row.id, decision, reason: decision === 'approve' ? undefined : reason }),
                })
                if (!response.ok) {
                    showToast(apiErrorText(await response.text(), t('error_generic')), 'error')
                    void mutate()
                    return
                }
                setConfirm(null)
                if (decision === 'delete') onDelete(row.id)
                void mutate()
            } catch {
                showToast(t('error_generic'), 'error')
            }
        })
    }
    if (data?.data === null || (!enabled && !data?.data)) return null
    const heading = t('portal_statement_issued')
    return (
        <Card title={heading} subtitle={rows.length > 0 ? `${countOf(t, locale, rows.length, 'statements')}. ${t('portal_statement_issued_hint')}` : t('portal_statement_issued_hint')} className="ui-doc-screen-only">
            {error ? <Button size="sm" onClick={() => { void mutate() }}>{t('try_again')}</Button> : data
                ? <DataList caption={heading} columns={columns} rows={paged.shown} rowKey={row => row.id} card={row => (
                    <ListCard title={title(row)}
                        status={state(row)}
                        note={lines(row).map(line => (
                            <div className="ui-meta" key={line.key}>{line.name}: {line.value}</div>
                        ))}
                        foot={actions(row)} />
                )} footer={paged.pageCount > 1 && <Pager page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage} />} />
                : <p role="status">{t('loading')}</p>}
            {confirm && <Dialog open title={t(confirm.decision === 'delete' ? 'portal_statement_delete_title' : labels[confirm.decision])}
                onClose={() => { if (!busy.running) setConfirm(null) }}
                actions={<><Button disabled={busy.running} onClick={() => setConfirm(null)}>{t('cancel')}</Button>
                    <Button variant={confirm.decision === 'delete' ? 'danger' : 'primary'} busy={busy.running}
                        disabled={confirm.decision !== 'approve' && !reason.trim()} onClick={submit}>{t(labels[confirm.decision])}</Button></>}>
                <p>{t(confirmations[confirm.decision])
                    .replace('{n}', number(confirm.row)).replace('{period}', statementPeriodLabel(confirm.row, locale))
                    .replace('{receipts}', receiptLabel(confirm.row)).replace('{client}', client ? nameIn(locale, { en: client.name, ar: client.nameAr }) : '')}</p>
                {confirm.decision !== 'approve' && <Field label={t('portal_statement_reason')}>{p => (
                    <TextArea {...p} maxLength={EXPENSE_REASON_MAX} required value={reason} onChange={event => setReason(event.target.value)} />
                )}</Field>}
            </Dialog>}
        </Card>
    )
}
