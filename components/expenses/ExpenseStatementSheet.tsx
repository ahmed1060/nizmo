'use client'

import { Details, DocGroup, DocNote, DocTable, DocTotal, DocumentSheet, type DocColumn } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { calendarDay } from '@/lib/calendar-day'
import { rangeIn } from '@/lib/calendar-text'
import { companyNameIn } from '@/lib/company-name'
import { STATUS_KEYS } from '@/lib/expenses'
import { toMajor } from '@/lib/payroll'
import { countedCharges, summaryGroups, type ExpenseStatement, type ExpenseStatementGroup, type ExpenseStatementRow } from '@/lib/expense-statement'

export function ExpenseStatementSheet({ statement }: { statement: ExpenseStatement }) {
    const { t, locale } = useLanguage()
    const digits = locale === 'ar' ? 'ar-EG' : 'en-GB'
    const dates = new Intl.DateTimeFormat(digits, { day: 'numeric', month: 'short', year: 'numeric' })
    const amounts = new Intl.NumberFormat(digits, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const day = (iso: string) => dates.format(calendarDay(iso))
    const money = (minor: number) => `${amounts.format(toMajor(minor))} ${t('egp')}`
    const count = (n: number) => n.toLocaleString(digits)
    const scope = t(statement.scope === 'team' ? 'expense_statement_team' : 'expense_statement_company')
    const { period } = statement
    const groups: DocColumn<ExpenseStatementGroup>[] = [
        { key: 'name', header: t('statement_col_cost_name'), cell: g => <bdi>{g.name}</bdi> },
        { key: 'count', header: t('statement_col_count'), amount: true, cell: g => count(countedCharges(g)) },
        { key: 'amount', header: t('expense_statement_claimed'), amount: true, cell: g => money(g.totalMinor) },
    ]
    const lines: DocColumn<ExpenseStatementRow>[] = [
        { key: 'day', header: t('expenses_col_date'), nowrap: true, cell: r => day(r.day) },
        { key: 'person', header: t('expenses_col_person'), cell: r => <><bdi>{r.person}</bdi>{r.details && <bdi className="ui-doc-cell-detail">{r.details}</bdi>}</> },
        { key: 'status', header: t('expenses_col_status'), cell: r => t(STATUS_KEYS[r.status]) },
        { key: 'amount', header: t('expenses_col_amount'), amount: true, cell: r => money(r.amountMinor) },
    ]

    return <DocumentSheet title={t('expense_statement_title')} company={{ name: companyNameIn(locale, statement.company), logoUrl: statement.company.logoUrl }}>
        <Details items={[
            { label: t('doc_period'), value: rangeIn(dates, calendarDay(period.from), calendarDay(period.to)) },
            { label: t('statement_issued_on'), value: day(statement.issuedOn) },
            { label: t('expense_statement_scope'), value: scope },
        ]} />
        <DocGroup><DocTotal label={t('expense_statement_total')} amount={money(statement.totalMinor)} /></DocGroup>
        {statement.groups.some(g => g.rows.some(r => r.status === 'REJECTED')) && <DocNote tone="neutral">{t('expense_statement_total_note')}</DocNote>}
        {!statement.count ? <p className="ui-doc-empty">{t('expenses_none_found')}</p> : <>
            <h2 className="ui-doc-group-title">{t('expense_statement_summary')}</h2>
            <DocTable caption={t('expense_statement_summary')} hideCaption columns={groups} rows={summaryGroups(statement.groups)} rowKey={g => g.key}
                card={g => <><span className="ui-doc-card-head"><bdi>{g.name}</bdi><bdi>{money(g.totalMinor)}</bdi></span><span>{t('statement_col_count')}: {count(countedCharges(g))}</span></>} />
            {statement.groups.map(group => <section key={group.key}>
                <h2 className="ui-doc-group-title"><bdi>{group.name}</bdi></h2>
                <DocTable caption={group.name} hideCaption columns={lines} rows={group.rows} rowKey={r => r.id}
                card={r => <>
                    <span className="ui-doc-card-day">{day(r.day)}</span>
                    <span className="ui-doc-card-head"><bdi>{r.person}</bdi><bdi>{money(r.amountMinor)}</bdi></span>
                    {r.details && <bdi className="ui-doc-card-detail">{r.details}</bdi>}
                    <span className="ui-doc-card-foot">{t(STATUS_KEYS[r.status])}</span>
                </>} />
            </section>)}
        </>}
    </DocumentSheet>
}
