'use client'

import { useState } from 'react'
import { PencilSimpleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { Button } from '@/components/ui'
import type { ExpenseRow } from '@/lib/expenses'
import { useBusyAction } from '@/lib/useBusyAction'
import { refusalWords } from './shared'

/**
 * Change and Delete, for one still waiting (LATER_CHANGES_PLAN.md §7.25,
 * §7.66; DESIGN.md §5.5, Expenses), on My costs and on the Expenses tab
 * alike: both for whoever added it, Delete alone for whoever may delete
 * others' before approval. Delete asks in place. A list draws both its table
 * row and its phone card, one shown, so `place` keeps each question's id its
 * own.
 */
export default function OwnActions({ expense, place, onChange, onDone }: {
    expense: ExpenseRow
    place: 'row' | 'card'
    /** Opens Change for it. */
    onChange: (expense: ExpenseRow) => void
    /** Deleted, or refused as decided or changed meanwhile: the list is drawn again. */
    onDone: () => void
}) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const action = useBusyAction()
    const [asking, setAsking] = useState(false)
    if (!expense.mayChange && !expense.mayDelete) return null

    const remove = async () => {
        const res = await fetch(`/api/expenses/${encodeURIComponent(expense.id)}`, {
            method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seenAt: expense.updatedAt }),
        }).catch(() => null)
        setAsking(false)
        if (!res) { showToast(t('error_generic'), 'error'); return }
        if (!res.ok) { showToast((await refusalWords(res, t)).text, 'error'); onDone(); return }
        showToast(t('expenses_deleted_toast'), 'success')
        onDone()
    }

    const question = `delete-${place}-${expense.id}`
    return asking
        ? (
            <div role="alertdialog" aria-labelledby={question} className="ui-inline-confirm">
                <strong id={question}>{t('expenses_delete_question')}</strong>
                <span className="ui-hint">{t('expenses_delete_hint')}</span>
                <span className="ui-row-actions">
                    <Button size="sm" onClick={() => setAsking(false)} disabled={action.running}>{t('expenses_keep')}</Button>
                    <Button size="sm" variant="danger" busy={action.running} onClick={() => { void action.run('delete', remove) }}>{t('delete')}</Button>
                </span>
            </div>
        )
        : (
            <span className="ui-row-actions">
                {expense.mayChange && <Button size="sm" variant="quiet" icon={PencilSimpleIcon} onClick={() => onChange(expense)}>{t('expenses_change')}</Button>}
                {expense.mayDelete && <Button size="sm" variant="quiet" onClick={() => setAsking(true)}>{t('delete')}</Button>}
            </span>
        )
}
