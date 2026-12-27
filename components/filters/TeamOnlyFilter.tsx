'use client'

import { UsersThreeIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Field, Select } from '@/components/ui'

/**
 * A list narrowed to the viewer's team, as a number on Home that counted
 * those opened it (LATER_CHANGES_PLAN.md §7.74): a filter that says so and
 * takes them back to everyone's. There only while it's on, for a list with
 * none of the client, location and saved name filters (./extra-filters.ts).
 */
export default function TeamOnlyFilter({ on, onClear }: { on: boolean; onClear: () => void }) {
    const { t } = useLanguage()
    if (!on) return null
    return (
        <Field label={t('team_filter_label')} hideLabel>{p => (
            <Select {...p} icon={UsersThreeIcon} value="team" onChange={e => { if (!e.target.value) onClear() }}
                options={[{ value: '', label: t('all_employees') }, { value: 'team', label: t('team_filter_mine') }]} />
        )}</Field>
    )
}
