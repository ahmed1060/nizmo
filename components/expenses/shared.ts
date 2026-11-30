'use client'

import { Fragment, createElement, type ReactNode } from 'react'
import useSWR from 'swr'
import { useCompany } from '@/context/CompanyContext'
import { useLanguage } from '@/context/LanguageContext'
import { forScope, loadFailed, scopedFetcher, scopedKey } from '@/lib/swr-scoped'
import type { ExpensePage, OwnTaskCostPage, ReceiptRule } from '@/lib/expenses'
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
    today: string
    /** Whom one may be added for, for whoever holds Pay expenses. */
    people: { id: string; name: string }[]
}

/** What the list is asked for: a page, and the filters, each asked of the server (Codex on PR 460). */
export type ExpenseQuery = { page?: number; taskPage?: number; status?: string; person?: string; q?: string }

/** The list, the Expenses tab's or, with `mine`, My costs'. A Super Admin's waits for a company picked. */
export function useExpenses(mine: boolean, superAdmin: boolean, query: ExpenseQuery = {}) {
    const { locale } = useLanguage()
    const { selectedCompanyId } = useCompany()
    const params = new URLSearchParams({ locale })
    if (mine) params.set('mine', '1')
    if (selectedCompanyId) params.set('companyId', selectedCompanyId)
    if (query.page && query.page > 1) params.set('page', String(query.page))
    if (query.taskPage && query.taskPage > 1) params.set('taskPage', String(query.taskPage))
    if (query.status && query.status !== 'all') params.set('status', query.status)
    if (query.person) params.set('person', query.person)
    if (query.q) params.set('q', query.q)
    const url = superAdmin && !selectedCompanyId ? null : `/api/expenses?${params}`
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
