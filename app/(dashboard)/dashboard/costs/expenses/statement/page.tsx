'use client'

import { useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { BuildingsIcon, CalendarBlankIcon, DownloadSimpleIcon, PrinterIcon, ReceiptIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr'
import DateRangePicker from '@/components/DateRangePicker'
import { Button, EmptyState, Page, PageHeader } from '@/components/ui'
import { ExpenseStatementSheet } from '@/components/expenses/ExpenseStatementSheet'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { EXPENSE_STATEMENT_LIMIT, type ExpenseStatement } from '@/lib/expense-statement'
import { fetcher, type SWRError } from '@/lib/swr-fetcher'
import { useCan, useViewer } from '@/lib/useCan'

const fetchStatement = (key: string) => fetcher(key).then((answer: { data: ExpenseStatement }) => ({ key, statement: answer.data }))

export default function ExpenseStatementPage() {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const { selectedCompanyId } = useCompany()
    const viewer = useViewer()
    const { can } = useCan()
    const router = useRouter()
    const pathname = usePathname()
    const params = useSearchParams()
    const [exporting, setExporting] = useState(false)
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const mayRead = can('expenses.approve') || can('expenses.pay')
    const from = params.get('from') || ''
    const to = params.get('to') || ''
    const query = new URLSearchParams({ locale, from, to })
    if (superAdmin && selectedCompanyId) query.set('companyId', selectedCompanyId)
    const key = mayRead && (!superAdmin || selectedCompanyId) ? `/api/expenses/statement?${query}` : null
    const { data, error, mutate, isValidating } = useSWR(key, fetchStatement)
    const statement = data?.key === key && !error ? data?.statement : undefined
    const failure = error as SWRError | undefined

    const pick = (start: string, end: string) => {
        const period = start && end ? `?${new URLSearchParams({ from: start, to: end })}` : ''
        router.replace(`${pathname}${period}`, { scroll: false })
    }

    const download = async () => {
        if (!statement || exporting) return
        setExporting(true)
        try {
            const [{ Workbook }, { writeExpenseStatement }] = await Promise.all([import('exceljs'), import('@/lib/expense-statement-excel')])
            const workbook = new Workbook()
            writeExpenseStatement(workbook, statement, t, locale)
            const buffer = await workbook.xlsx.writeBuffer()
            const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
            const link = document.createElement('a')
            link.href = url
            link.download = `${t('expense_statement_title')} ${statement.period.from} – ${statement.period.to}.xlsx`
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
            showToast(t('expense_statement_export_failed'), 'error')
        } finally {
            setExporting(false)
        }
    }

    return <Page>
        <PageHeader title={t('expense_statement_title')} back={{ href: '/dashboard/costs?tab=expenses', label: t('costs_tab_expenses') }}
            action={statement && <div className="ui-row-actions">
                <Button icon={DownloadSimpleIcon} busy={exporting} onClick={() => { void download() }}>{t('download_excel')}</Button>
                <Button variant="primary" icon={PrinterIcon} onClick={() => window.print()} data-works-offline>{t('doc_print')}</Button>
            </div>} />
        {key && <div className="ui-doc-controls">
            <DateRangePicker label={t('doc_period')} dateFrom={from || statement?.period.from || ''} dateTo={to || statement?.period.to || ''} onChange={pick} />
        </div>}
        {statement ? <ExpenseStatementSheet statement={statement} /> : <div className="ui-panel">
            {!mayRead ? <EmptyState icon={ReceiptIcon} title={t('doc_not_found')} />
                : !key ? <EmptyState icon={BuildingsIcon} title={t('expenses_pick_company')} />
                : failure?.info?.code === 'EXPENSE_STATEMENT_TOO_MANY'
                    ? <EmptyState icon={CalendarBlankIcon} title={t('expense_statement_too_many').replace('{max}', EXPENSE_STATEMENT_LIMIT.toLocaleString(locale))} />
                    : failure ? <EmptyState icon={WarningCircleIcon} title={t('doc_load_failed')} action={<Button busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button>} />
                        : <div role="status"><EmptyState icon={ReceiptIcon} title={t('loading')} /></div>}
        </div>}
    </Page>
}
