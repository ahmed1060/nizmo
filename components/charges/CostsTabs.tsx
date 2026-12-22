'use client'

import { useLanguage } from '@/context/LanguageContext'
import { TabLinks } from '@/components/ui'
import type { TranslationKey } from '@/lib/translations'

export type CostsTab = 'employee' | 'charges' | 'advances' | 'expenses' | 'client-expenses' | 'mine'

const TABS: Record<CostsTab, { href: string; label: TranslationKey }> = {
    employee: { href: '/dashboard/costs', label: 'costs_tab_employee' },
    charges: { href: '/dashboard/costs?tab=charges', label: 'costs_tab_charges' },
    advances: { href: '/dashboard/costs?tab=advances', label: 'costs_tab_advances' },
    expenses: { href: '/dashboard/costs?tab=expenses', label: 'costs_tab_expenses' },
    'client-expenses': { href: '/dashboard/costs?tab=client-expenses', label: 'client_expenses_title' },
    mine: { href: '/dashboard/costs?tab=mine', label: 'my_costs_title' },
}

/**
 * The Costs page's tabs: Employee costs, Charged to clients (CLIENTS_PLAN.md
 * §6.4), Cash advances (§7.5) and Expenses (LATER_CHANGES_PLAN.md §7.25),
 * those this person sees, and My costs, last, for whoever adds their own
 * expenses but has no Expenses tab. While some expenses wait, a count beside its name,
 * in waiting's colours, and said in full to a screen reader.
 */
export default function CostsTabs({ current, tabs, waiting = 0 }: { current: CostsTab; tabs: CostsTab[]; waiting?: number }) {
    const { t, locale } = useLanguage()
    const label = (tab: CostsTab) => tab === 'expenses' && waiting > 0
        ? <>
            <span aria-hidden="true">{t(TABS[tab].label)}{' '}<span className="ui-tab-count ui-tab-count-waiting">{waiting.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')}</span></span>
            <span className="ui-visually-hidden">{t('costs_tab_expenses_waiting').replace('{n}', waiting.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB'))}</span>
        </>
        : t(TABS[tab].label)
    return (
        <TabLinks
            label={t('costs_tabs_label')}
            oneLine
            items={tabs.map(tab => ({ href: TABS[tab].href, label: label(tab), current: tab === current }))}
        />
    )
}
