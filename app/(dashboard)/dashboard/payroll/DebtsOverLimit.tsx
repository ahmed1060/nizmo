'use client'
import { useState } from 'react'
import { Button, Card, DisclosureRow } from '@/components/ui'
import { MoveDialog } from '@/components/profile/SalaryAdvancesCard'
import { useLanguage } from '@/context/LanguageContext'
import { isDebtLine, type DebtsOver } from '@/lib/debts-limit'
import type { AdvanceBalance } from '@/lib/salary-advance-repay'
import type { TranslationKey } from '@/lib/translations'
import { payslipLineLabel } from '@/lib/payslip-line-label'

/** Whose debts take more than the company's limit, as the register's answer has them; none while nobody's do. */
export type DebtsOverView = { percent: number; people: (DebtsOver & { move: AdvanceBalance | null })[] }

type Entry = { userId: string; name: string; nameAr?: string | null; lines: { kind: 'EARNING' | 'DEDUCTION'; label: string; amountMinor: number; source: string; sourceId?: string | null }[] }

/**
 * A draft's warning of whose debts take more of the month's pay than the
 * company's limit on all of them (DESIGN.md §5.5, Debts over the limit):
 * how much over, how it was worked out once a name is opened, and, where a
 * salary advance's installment is part of it, moving that to a later month,
 * in the same dialog as on the person's profile. It never stops an approval.
 */
export function DebtsOverLimit({ over, entries, named, money, onMoved }: {
    over: DebtsOverView
    entries: Entry[]
    /** A person in the page's language. */
    named: (person: { name: string; nameAr?: string | null }) => string
    money: (minor: number) => string
    /** The installment moved, or changed meanwhile: the register is read again. */
    onMoved: () => void
}) {
    const { t, locale } = useLanguage()
    const [open, setOpen] = useState<string | null>(null)
    const [moving, setMoving] = useState<AdvanceBalance | null>(null)
    const share = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 2 })
    const say = (key: TranslationKey, percent: number) => t(key).replace('{percent}', share(percent))
    return (
        <Card tone="waiting" title={t('payroll_debts_over')}>
            <p>{say('payroll_debts_over_msg', over.percent)}</p>
            <ul className="ui-rows" aria-label={t('payroll_debts_over')}>
                {over.people.map(p => {
                    const entry = entries.find(e => e.userId === p.userId)
                    if (!entry) return null
                    const { move } = p
                    return (
                        <DisclosureRow
                            key={p.userId}
                            open={open === p.userId}
                            onToggle={() => setOpen(open === p.userId ? null : p.userId)}
                            title={named(entry)}
                            // With no net pay there's nothing for it to be a share of.
                            detail={(p.netMinor > 0 ? say('payroll_debts_over_detail', p.takenMinor / p.netMinor * 100) : t('payroll_debts_over_detail_no_net'))
                                .replace('{amount}', money(p.takenMinor))}
                            end={<>
                                <span className="ui-num">{t('payroll_debts_over_by').replace('{amount}', money(p.takenMinor - p.capMinor))}</span>
                                {move && <Button size="sm" aria-label={t('salary_advance_move_for').replace('{name}', named(entry))} onClick={() => setMoving(move)}>{t('salary_advance_move_button')}</Button>}
                            </>}
                            label={t('payroll_debts_over_lines').replace('{name}', named(entry))}
                            lines={[
                                { label: t('payroll_debts_net'), value: money(p.netMinor) },
                                { label: say('payroll_debts_cap', over.percent), value: money(p.capMinor) },
                                ...entry.lines.filter(isDebtLine).map(line => ({ label: payslipLineLabel(line, t, locale), value: `−${money(line.amountMinor)}` })),
                            ]}
                        />
                    )
                })}
            </ul>
            {moving && <MoveDialog advance={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); onMoved() }} />}
        </Card>
    )
}
