'use client'

import { useId, useState } from 'react'
import useSWR from 'swr'
import AssigneeChecklist, { type Assignable } from '@/components/forms/AssigneeChecklist'
import { personName, type PersonNames } from '@/lib/names'
import { Button, Dialog, Field, Select, TextArea, TextInput } from '@/components/ui'
import SafeDate from '@/components/SafeDate'
import { EXTEND_DAYS_MAX, EXTEND_REASON_MAX, extendDaysOf, extendedDeadline } from '@/lib/deadline-extension'
import { useNow } from '@/lib/useNow'
import { useLanguage } from '@/context/LanguageContext'
import { fetcher } from '@/lib/swr-fetcher'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { fill } from '@/components/attendance-calendar/fill'
import type { TranslationKey } from '@/lib/translations'

/**
 * What the transfer would do (task transfer in place): with what's held for
 * the task (CLIENTS_PLAN.md §7.9, 7h), and, past its date, the extension it
 * needs.
 */
export type TransferPreview = {
    moves: {
        /** Their names in both languages, for the page's (PR 413). */
        person: { id: string } & PersonNames
        what: 'PASSED' | 'RUNNING'
        to: ({ id: string } & PersonNames) | null
        /** Only for whoever may see their cash advance, or it's their own. */
        amount: number | null
    }[]
    pickReceiver: boolean
    /** Its date that counts, passed: extended as it's transferred, by whoever may. */
    overdue: { deadline: string; mayExtend: boolean } | null
}

/** What the transfer sends besides who has it. */
export type TransferChoices = { heldGoesTo: string | null; reason: string; extendDays: number | null }

/** Each line's words: with its amount, or without where it isn't theirs to see. */
const LINE: Record<string, [TranslationKey, TranslationKey]> = {
    PASSED: ['transfer_held_passed', 'transfer_held_passed_hidden'],
    PICK: ['transfer_held_passed_pick', 'transfer_held_passed_pick_hidden'],
    RUNNING: ['transfer_held_running', 'transfer_held_running_hidden'],
}

/**
 * Moving a task to other people, the task itself (DESIGN.md §5.5; task
 * transfer in place): the shared people checklist, found by name, in a
 * dialog, then who leaves it and who joins it, and an optional reason. Who
 * can be picked, and who is, live with the page, which loads them and sends
 * the transfer.
 *
 * Past its date, the days it's extended by, with the new date, or, for
 * someone who may not extend it, that they can't transfer it now. Where
 * anyone taken off it holds cash advance money for it (DESIGN.md §5.5,
 * Dialog; CLIENTS_PLAN.md §7.9, 7h), what happens to it, worked out by the
 * server as the transfer will do it; and who takes it, where it's left with
 * more than one person. The main button waits for what's said to be for
 * what's picked.
 */
export default function TaskTransferModal({ taskId, task, timeZone, isOpen, onClose, people, onRetry, retrying, transferAssigneeIds, setTransferAssigneeIds, transferring, onTransfer }: {
    taskId: string
    /** Its dates and who has it now, for the new date and who leaves it. */
    task: { deadline: string | Date; extendedTo?: string | Date | null; assignees: ({ id: string } & PersonNames)[] }
    timeZone: string
    isOpen: boolean
    onClose: () => void
    /** Undefined while they load, null when they couldn't be. */
    people: Assignable[] | null | undefined
    onRetry: () => void
    retrying: boolean
    transferAssigneeIds: string[]
    setTransferAssigneeIds: (ids: string[]) => void
    transferring: boolean
    /** With who takes what those taken off hold, where it's picked, the reason, and the days past its date. */
    onTransfer: (choices: TransferChoices) => void
}) {
    const { t, locale } = useLanguage()
    const id = useId()
    const [goesTo, setGoesTo] = useState('')
    const [reason, setReason] = useState('')
    const [days, setDays] = useState('3')
    // Each time it opens, nobody's picked to take it yet, with no reason, 3 days to start.
    useAdjustOnChange([isOpen], () => { if (isOpen) { setGoesTo(''); setReason(''); setDays('3') } })
    const today = useNow()
    // Only someone it's going to; unpicked as they're taken off the list.
    const picked = transferAssigneeIds.includes(goesTo) ? goesTo : ''

    const key = isOpen && transferAssigneeIds.length > 0
        ? `/api/tasks/${encodeURIComponent(taskId)}/transfer?to=${transferAssigneeIds.map(encodeURIComponent).join(',')}&goesTo=${encodeURIComponent(picked)}`
        : null
    const { data, error, isValidating, mutate } = useSWR<{ data: TransferPreview }>(key, fetcher)
    const current = key && data ? data.data : null
    // The last one worked out stays while the next is, so the dialog doesn't jump.
    const [shown, setShown] = useState<TransferPreview | null>(null)
    useAdjustOnChange([current], () => { if (current) setShown(current) })
    const preview = current ?? shown
    const failed = !!error && !current

    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    // In the page's language, or the one they have (PR 412).
    const nameOf = (person: string) => {
        const p = people?.find(x => x.id === person)
        return p ? personName(p, locale) : ''
    }
    const line = (m: TransferPreview['moves'][number]) => {
        const [withAmount, without] = LINE[m.what === 'PASSED' && !m.to ? 'PICK' : m.what]
        return fill(t(m.amount === null ? without : withAmount), {
            name: <bdi>{personName(m.person, locale)}</bdi>,
            amount: m.amount === null ? '' : <span className="ui-num">{money(m.amount)}</span>,
            to: <bdi>{m.to ? personName(m.to, locale) : ''}</bdi>,
        })
    }

    // Who leaves it and who joins it, by name.
    const has = task.assignees.map(person => person.id)
    const leaving = task.assignees.filter(person => !transferAssigneeIds.includes(person.id)).map(person => personName(person, locale))
    const joining = transferAssigneeIds.filter(person => !has.includes(person)).map(nameOf)
    const changed = leaving.length > 0 || joining.length > 0
    const names = (list: string[]) => <bdi>{list.join(locale === 'ar' ? '، ' : ', ')}</bdi>

    // Past its date: days from today on the company's clock, as Extend deadline counts them.
    const overdue = preview?.overdue ?? null
    const counted = extendDaysOf(days)
    const newDate = overdue?.mayExtend && counted !== null ? extendedDeadline(task, counted, timeZone, new Date(today)) : null

    // Waits for what's said to be for what's picked, a pick where one's needed,
    // a change, and the days where its date has passed.
    const ready = !!current && changed && !(current.pickReceiver && !picked)
        && (!current.overdue || (current.overdue.mayExtend && counted !== null))
    const showsHeld = !!preview && preview.moves.length > 0

    return (
        <Dialog
            open={isOpen}
            onClose={onClose}
            title={t('transfer_task_title')}
            actions={<>
                <Button onClick={onClose}>{t('cancel')}</Button>
                <Button variant="primary" onClick={() => onTransfer({ heldGoesTo: picked || null, reason: reason.trim(), extendDays: current?.overdue ? counted : null })} disabled={transferAssigneeIds.length === 0 || !ready} busy={transferring}>{t('confirm_transfer_button')}</Button>
            </>}
        >
            <p>{t('transfer_task_msg')}</p>
            <AssigneeChecklist
                people={people}
                value={transferAssigneeIds}
                onChange={setTransferAssigneeIds}
                onRetry={onRetry}
                retrying={retrying}
            />
            {changed && (
                <ul className="ui-dialog-list" aria-live="polite">
                    {leaving.length > 0 && <li>{fill(t('transfer_leaves'), { names: names(leaving) })}</li>}
                    {joining.length > 0 && <li>{fill(t('transfer_joins'), { names: names(joining) })}</li>}
                </ul>
            )}
            <Field label={t('transfer_reason_label')}>{p => (
                <TextArea {...p} name="reason" rows={2} maxLength={EXTEND_REASON_MAX} autoComplete="off"
                    value={reason} onChange={e => setReason(e.target.value)} />
            )}</Field>
            {overdue && (overdue.mayExtend ? <>
                <p className="ui-hint ui-hint-waiting" role="status">{fill(t('transfer_overdue'), { date: <SafeDate date={overdue.deadline} locale={locale} /> })}</p>
                <Field label={t('obligation_extend_days')} hint={t('obligation_extend_days_hint')}>{p => (
                    <TextInput {...p} name="extendDays" type="number" inputMode="numeric" min={1} max={EXTEND_DAYS_MAX} step={1}
                        value={days} onChange={e => setDays(e.target.value)} />
                )}</Field>
                {newDate && (
                    <p className="ui-hint" aria-live="polite">{fill(t('obligation_extend_new'), { date: <SafeDate date={newDate} locale={locale} /> })}</p>
                )}
            </> : (
                <p className="ui-error" role="status">{fill(t('transfer_overdue_not_allowed'), { date: <SafeDate date={overdue.deadline} locale={locale} /> })}</p>
            ))}
            {failed ? (
                <div className="ui-transfer-held" aria-live="polite">
                    <p className="ui-error">{t('transfer_held_failed')}</p>
                    <Button size="sm" onClick={() => { void mutate() }} busy={isValidating}>{t('try_again')}</Button>
                </div>
            ) : showsHeld && preview && (
                // Said to screen readers as it changes: once it's in, not while the last stands in.
                <section className="ui-transfer-held" aria-labelledby={`${id}-held`} aria-live="polite" aria-busy={!current || undefined}>
                    <h3 id={`${id}-held`} className="ui-settlement-title">{t('transfer_held_title')}</h3>
                    <ul className="ui-dialog-list">{preview.moves.map(m => <li key={m.person.id}>{line(m)}</li>)}</ul>
                    {preview.pickReceiver && (
                        <Field label={t('transfer_held_to_label')} hint={t('transfer_held_to_hint')}>{p => (
                            <Select {...p} name="heldGoesTo" value={picked} onChange={e => setGoesTo(e.target.value)} options={[
                                { value: '', label: t('transfer_held_to_none') },
                                ...transferAssigneeIds.map(person => ({ value: person, label: nameOf(person) })),
                            ]} />
                        )}</Field>
                    )}
                </section>
            )}
        </Dialog>
    )
}
