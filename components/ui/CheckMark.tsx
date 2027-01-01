import type { ReactNode } from 'react'
import { CheckIcon, ExclamationMarkIcon, MinusIcon } from '@phosphor-icons/react/ssr'
import { Icon, type PhosphorIcon } from './Icon'
import type { StatusTone } from './StatusBadge'

/** What a check found: fine, something to look at, or nothing to go by. */
export type CheckTone = Extract<StatusTone, 'good' | 'problem' | 'neutral'>

const ICONS: Record<CheckTone, PhosphorIcon> = { good: CheckIcon, problem: ExclamationMarkIcon, neutral: MinusIcon }

/**
 * One check's mark (DESIGN.md §5.5; LATER_CHANGES_PLAN.md §7.83): a small
 * circle in its meaning's badge colours with its icon, and its words, for a
 * list whose every row has several checks side by side, where a badge for
 * each would be a wall of pills. The words say what the circle does. In a
 * table it stands over its words, so that its column stays narrow.
 */
export function CheckMark({ tone, children }: { tone: CheckTone; children: ReactNode }) {
    return (
        <span className="ui-check-mark" data-tone={tone}>
            <span className={`ui-check-mark-dot ui-badge-${tone}`} aria-hidden="true"><Icon icon={ICONS[tone]} size={12} weight="bold" /></span>
            <span>{children}</span>
        </span>
    )
}
