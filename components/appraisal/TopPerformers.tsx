'use client'

import { useOptimistic, useTransition, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Section, SectionLink } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { withValue } from '@/lib/address-state'
import { OPENING_PERIOD, withPeriod } from '@/lib/appraisal-period'
import PeriodPicker from './PeriodPicker'

/**
 * Home's top performers (LATER_CHANGES_PLAN.md §7.38, §7.72): their section,
 * with the period they're over, kept in Home's address, and a way to
 * everyone's on the same one. Home's server page ranks and draws them, again
 * for each period picked; the last ones stay, dimmed, until they're in.
 */
export default function TopPerformers({ period, allEmployees, children }: {
    period: string
    /** Whether the viewer has the Employees page to go to. */
    allEmployees: boolean
    children: ReactNode
}) {
    const { t } = useLanguage()
    const router = useRouter()
    const path = usePathname()
    const address = useSearchParams()
    const [busy, start] = useTransition()
    const [picked, setPicked] = useOptimistic(period)
    const pick = (next: string) => start(() => {
        setPicked(next)
        router.replace(`${path}${withValue(address.toString(), 'period', next === OPENING_PERIOD ? '' : next)}`, { scroll: false })
    })
    return (
        <Section title={t('appraisal_top')} action={(
            <div className="ui-section-actions ui-period-actions">
                {/* The owner's five: a custom one is on the Employees page. */}
                <PeriodPicker value={picked} onChange={pick} custom={false} />
                {allEmployees && <SectionLink href={withPeriod('/dashboard/employees?sort=performance_desc', picked)}>{t('appraisal_all_employees')}</SectionLink>}
            </div>
        )}>
            <div className="ui-period-result" aria-busy={busy} aria-live="polite">{children}</div>
        </Section>
    )
}
