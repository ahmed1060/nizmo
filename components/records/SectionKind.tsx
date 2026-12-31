'use client'

import { FileTextIcon, TextAlignLeftIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Choice, Icon, StatusBadge } from '@/components/ui'
import { RECORD_SECTION_KINDS, type RecordSectionKind } from '@/lib/record-sections'

/** A section's mark, beside its name: a page of documents, or lines of text. */
export const SECTION_KIND_ICON = { DOCUMENTS: FileTextIcon, TEXT: TextAlignLeftIcon } as const

/** What a section holds, as its badge (CLIENTS_PLAN.md §9.1). */
export function SectionKindBadge({ kind }: { kind: RecordSectionKind }) {
    const { t } = useLanguage()
    return (
        <StatusBadge tone={kind === 'TEXT' ? 'neutral' : 'progress'}>
            {/* Its lines start where the page's text does. */}
            <Icon icon={SECTION_KIND_ICON[kind]} size={14} directional={kind === 'TEXT'} />
            {t(`records_kind_${kind}`)}
        </StatusBadge>
    )
}

/** What a section holds, picked as it's added, or changed while it's empty. */
export function SectionKindChoice({ name, value, onChange, disabled = false, hint }: {
    name: string
    value: RecordSectionKind
    onChange: (kind: RecordSectionKind) => void
    disabled?: boolean
    hint?: string
}) {
    const { t } = useLanguage()
    return (
        <Choice
            legend={t('records_kind')}
            name={name}
            value={value}
            onChange={onChange}
            hint={hint}
            options={RECORD_SECTION_KINDS.map(kind => ({ value: kind, label: t(`records_kind_${kind}`), hint: t(`records_kind_hint_${kind}`), disabled }))}
        />
    )
}
