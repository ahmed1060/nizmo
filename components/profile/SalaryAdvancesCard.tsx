'use client'

import useSWR from 'swr'
import { Button, Card, Details, StatusBadge } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { fetcher } from '@/lib/swr-fetcher'
import { dayLabel } from '@/lib/end-contract'
import { countOf } from '@/lib/plural'
import { moneyText } from '@/lib/salary-advance'
import { payrollMonthName } from '@/lib/salary-advance-words'
import type { AdvanceBalance } from '@/lib/salary-advance-repay'

/**
 * A person's salary advances (LATER_CHANGES_PLAN.md §7.5, step 4; DESIGN.md
 * §5.5, Paying back a salary advance), on their profile under Payroll
 * deductions, where their salary is (lib/profile-access.ts). Each approved
 * one, with what's paid back, what's left and the next installment; there
 * only while they have one. Waiting ones are on the Requests page alone.
 */
export default function SalaryAdvancesCard({ userId }: { userId: string }) {
    const { t } = useLanguage()
    const { data, error, isValidating, mutate } = useSWR(`/api/users/${encodeURIComponent(userId)}/salary-advances`, fetcher)
    const advances: AdvanceBalance[] | null = data?.data?.advances ?? null

    if (!advances) {
        // Nothing's shown until there's something to say, as Payroll deductions' card.
        if (!error) return null
        return (
            <Card title={t('salary_advances_title')}>
                <p className="ui-card-note" role="status">{t('salary_advance_balance_load_failed')} <Button size="sm" busy={isValidating} onClick={() => { void mutate() }}>{t('try_again')}</Button></p>
            </Card>
        )
    }
    if (advances.length === 0) return null
    return (
        <Card title={t('salary_advances_title')}>
            {advances.map(a => <Advance key={a.id} advance={a} />)}
        </Card>
    )
}

function Advance({ advance: a }: { advance: AdvanceBalance }) {
    const { t, locale } = useLanguage()
    const digits = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const heading = `salary-advance-${a.id}`
    const items = [
        { label: t('salary_advance_approved_on'), value: dayLabel(a.approvedOn, locale) },
        {
            label: t('salary_advance_paid_back'),
            value: t('salary_advance_paid_back_value')
                .replace('{amount}', moneyText(a.paidMinor, locale))
                .replace('{n}', digits(a.taken))
                .replace('{count}', countOf(t, locale, a.months, 'installments')),
        },
        ...(a.next ? [
            { label: t('salary_advance_left'), value: `${moneyText(a.leftMinor, locale)} ${t('egp')}` },
            {
                label: t('salary_advance_next'),
                value: t('salary_advance_next_value').replace('{amount}', moneyText(a.next.amountMinor, locale)).replace('{month}', payrollMonthName(locale, a.next)),
            },
        ] : []),
    ]
    return (
        // A titled part of the card, as each access review is.
        <section className="ui-subsection" aria-labelledby={heading}>
            <h3 className="ui-subsection-title" id={heading}>
                {t('salary_advance_card_of').replace('{amount}', moneyText(a.amountMinor, locale))}{' '}
                {a.repaid
                    ? <StatusBadge tone="good">{t('salary_advance_repaid')}</StatusBadge>
                    : <StatusBadge tone="progress">{t('salary_advance_repaying')}</StatusBadge>}
            </h3>
            <Details items={items} />
        </section>
    )
}
