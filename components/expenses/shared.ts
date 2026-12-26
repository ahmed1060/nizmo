'use client'

import { Fragment, createElement, type ReactNode } from 'react'
import useSWR from 'swr'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import type { ExpensePage, ExpenseRow, OwnTaskCostPage, ReceiptRule } from '@/lib/expenses'
import { dayLabel } from '@/lib/cash-advances'
import { payslipMonthName } from '@/lib/expense-payslip'
import type { TranslationKey } from '@/lib/translations'

/**
 * What the Expenses tab, My costs and their dialogs share (LATER_CHANGES_PLAN.md
 * §7.25; DESIGN.md §5.5, Expenses): the list as the server sends it, an
 * amount in the page's digits, and each refusal in the page's language.
 */

export type ExpensesData = ExpensePage & {
    /** My costs' task costs, a page at a time; null on the Expenses tab. */
    taskCosts: OwnTaskCostPage | null
    rule: ReceiptRule
    /** The company keeps cost names to its saved list (PR 460). */
    namesFromList: boolean
    today: string
    /** Whom one may be added for, for whoever holds Pay expenses. */
    people: { id: string; name: string }[]
}

/** What the list is asked for: a page, and the filters, each asked of the server (Codex on PR 460). */
export type ExpenseQuery = { page?: number; taskPage?: number; status?: string; person?: string; costName?: string; approved?: string; q?: string; team?: boolean }

/** What the list is asked with: the page's language, whose, the company in view, the page and each filter (PR 460). */
export function expensesParams(locale: string, mine: boolean, companyId: string | null | undefined, query: ExpenseQuery): string {
    const params = new URLSearchParams({ locale })
    if (mine) params.set('mine', '1')
    if (companyId) params.set('companyId', companyId)
    if (query.page && query.page > 1) params.set('page', String(query.page))
    if (query.taskPage && query.taskPage > 1) params.set('taskPage', String(query.taskPage))
    if (query.status && query.status !== 'all') params.set('status', query.status)
    if (query.person) params.set('person', query.person)
    if (query.costName) params.set('costName', query.costName)
    if (query.approved) params.set('approved', query.approved)
    if (query.q) params.set('q', query.q)
    if (query.team) params.set('team', '1')
    return params.toString()
}

/** The list, the Expenses tab's or, with `mine`, My costs'. A Super Admin's waits for a company picked. */
export function useExpenses(mine: boolean, superAdmin: boolean, query: ExpenseQuery = {}) {
    const { locale } = useLanguage()
    const { selectedCompanyId } = useCompany()
    const url = superAdmin && !selectedCompanyId ? null : `/api/expenses?${expensesParams(locale, mine, selectedCompanyId, query)}`
    const { data: scoped, error, isLoading, isValidating, mutate } = useSWR(scopedKey(url, selectedCompanyId), scopedFetcher, { keepPreviousData: true })
    const result = forScope<{ data: ExpensesData }>(scoped, selectedCompanyId)
    const failed = loadFailed(scoped, error, url)
    return { url, data: failed ? undefined : result?.data, failed, isLoading: isLoading && !result, isValidating, reload: () => { void mutate() } }
}

/** An amount, "1,270.00 EGP", in the page's digits. */
export function moneyIn(locale: string, egp: string) {
    return (n: number | string) => `${Number(n).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${egp}`
}

/** What a refusal's code says, in the page's language; null for one the screen has no words of its own for. */
export const REFUSAL_KEYS: Record<string, TranslationKey> = {
    EXPENSE_AMOUNT_NOT_NUMBER: 'expenses_err_not_number',
    EXPENSE_AMOUNT_NOT_POSITIVE: 'expenses_err_not_positive',
    EXPENSE_AMOUNT_PIASTRE: 'expenses_err_piastre',
    EXPENSE_AMOUNT_TOO_LARGE: 'expenses_err_too_large',
    EXPENSE_DATE_INVALID: 'expenses_err_date',
    EXPENSE_PURPOSE_INVALID: 'expenses_err_purpose',
    EXPENSE_ALREADY_DECIDED: 'expenses_err_already_decided',
    EXPENSE_NOT_FOUND: 'expenses_err_already_decided',
    EXPENSE_CHANGED: 'expenses_err_changed',
    EXPENSE_ALREADY_PAID: 'expenses_err_already_paid',
    EXPENSE_NOT_APPROVED: 'expenses_err_already_decided',
    EXPENSE_CUSTODY_NOT_HELD: 'expenses_err_custody_not_held',
    EXPENSE_CUSTODY_INVALID: 'expenses_err_custody_invalid',
    EXPENSE_PAYSLIP_UNAVAILABLE: 'expenses_err_payslip_unavailable',
}

/** The refusal in the page's language where the screen has words for it, else as the server said it. */
export async function refusalWords(res: Response, t: (key: TranslationKey) => string): Promise<{ code: string | null; text: string }> {
    const body = await res.json().catch(() => null) as { code?: string; error?: string } | null
    const code = body?.code ?? null
    const key = code ? REFUSAL_KEYS[code] : undefined
    return { code, text: key ? t(key) : body?.error || t('error_generic') }
}

/** "Why: {reason}", the reason kept apart from the words around it, as it may be in the other language. */
export function whyRejected(t: (key: TranslationKey) => string, reason: string): ReactNode {
    const [before, after = ''] = t('expenses_why').split('{reason}')
    return createElement(Fragment, null, before, createElement('bdi', null, reason), after)
}

/** An expense's cost name, and its details under it in the muted colour, each kept in its own direction (PR 460). */
export function costNameOf(expense: { purpose: string; details: string | null }): ReactNode {
    return createElement(Fragment, null,
        createElement('span', null, createElement('bdi', null, expense.purpose)),
        expense.details ? createElement('div', { className: 'ui-hint' }, createElement('bdi', null, expense.details)) : null)
}

/**
 * How and when a paid one was paid back (25b-1): "Paid back in cash, 30 Nov
 * 2026", "from custody", or "120.00 EGP from custody, 60.00 EGP in cash";
 * on a payslip (25b-2), "Paid back on November's payslip, 30 Nov 2026", and
 * before that month's payroll is approved, "On November's payslip". Null for
 * one not paid back nor waiting for a payslip.
 */
export function paidHow(t: (key: TranslationKey) => string, expense: Pick<ExpenseRow, 'amount' | 'payWay' | 'fromCustody' | 'paidOn' | 'status' | 'payslip'>, money: (n: number | string) => string, locale: string): string | null {
    const day = expense.paidOn ? dayLabel(expense.paidOn, locale) : ''
    if (expense.payWay === 'SETTLEMENT') {
        return expense.status === 'PAID'
            ? t('expenses_paid_SETTLEMENT').replace('{date}', day)
            : expense.status === 'APPROVED' ? t('expenses_on_settlement') : null
    }
    if (expense.payWay === 'PAYSLIP' && expense.payslip) {
        const month = payslipMonthName(expense.payslip, locale)
        return expense.status === 'PAID'
            ? t('expenses_paid_PAYSLIP').replace('{month}', month).replace('{date}', day)
            : expense.status === 'APPROVED' ? t('expenses_on_payslip').replace('{month}', month) : null
    }
    if (expense.status !== 'PAID') return null
    const custody = Number(expense.fromCustody ?? 0)
    const cash = Math.round((Number(expense.amount) - custody) * 100) / 100
    if (expense.payWay === 'CUSTODY' && cash > 0) {
        return t('expenses_paid_split').replace('{custody}', money(custody)).replace('{cash}', money(cash)).replace('{date}', day)
    }
    return t(expense.payWay === 'CUSTODY' ? 'expenses_paid_CUSTODY' : 'expenses_paid_CASH').replace('{date}', day)
}
