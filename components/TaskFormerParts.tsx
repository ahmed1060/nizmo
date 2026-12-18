'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckIcon, PaperPlaneTiltIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import SafeDate from '@/components/SafeDate'
import { Button, Card, Dialog, Field, StatusBadge, TextArea, type StatusTone } from '@/components/ui'
import { useBusyAction } from '@/lib/useBusyAction'
import { useCan } from '@/lib/useCan'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import { partsOf, type FormerPart } from '@/lib/former-parts'
import { personName } from '@/lib/names'
import { cents } from '@/lib/task-costs'
import { TASK_NOTE_MAX } from '@/lib/new-task'
import { EXTEND_REASON_MAX } from '@/lib/deadline-extension'

/**
 * The parts of the people taken off a task in a transfer (task transfer in
 * place, PR 3): each person's own card, to hand theirs in, and the card of
 * everyone taken off it, for whoever reviews them. The server decides each
 * action again (lib/services/task-part.service.ts); these only offer what it
 * would take. Paying their costs is done on the Costs page, never here.
 */

type Person = { id: string; firstName?: string | null; lastName?: string | null; firstNameAr?: string | null; lastNameAr?: string | null; teamLeaderId?: string | null }
type PartAction = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'CLOSE'

/**
 * What someone did on the task: their check-ins, what their costs come to,
 * and what is still owed to them for those costs: what a cash advance paid
 * or was already paid back isn't owed again.
 */
export function partFigures(task: any, person: string): { checkIns: number; spent: number; due: number } {
    const logs: any[] = Array.isArray(task.comments) ? task.comments : []
    const rows: any[] = Array.isArray(task.costs) ? task.costs.filter((c: any) => c?.authorId === person) : []
    return {
        checkIns: logs.filter(l => l?.type === 'LOCATION_ADDED' && l.authorId === person).length,
        spent: cents(rows.reduce((sum, c) => sum + Number(c.amount || 0), 0)),
        due: cents(rows.filter(c => !c.reimbursement).reduce((sum, c) => sum + Math.max(0, Number(c.amount || 0) - Number(c.fromAdvance || 0)), 0)),
    }
}

/** A part's state as a pill; none for someone taken off before parts were kept, paid with the task. */
export function partBadge(part: FormerPart | undefined): { tone: StatusTone; key: 'part_status_open' | 'part_status_submitted' | 'part_status_approved' | 'part_status_closed' | 'part_status_rejected' } | null {
    if (!part) return null
    if (part.status === 'SUBMITTED') return { tone: 'waiting', key: 'part_status_submitted' }
    if (part.status === 'REJECTED') return { tone: 'problem', key: 'part_status_rejected' }
    if (part.status === 'APPROVED') return { tone: 'good', key: part.closed ? 'part_status_closed' : 'part_status_approved' }
    return { tone: 'waiting', key: 'part_status_open' }
}

function usePartAction(taskId: string) {
    const { t } = useLanguage()
    const { showToast } = useToast()
    const router = useRouter()
    return async (body: { action: PartAction; userId?: string; note?: string; reason?: string }, done: string): Promise<boolean> => {
        const res = await fetch(`/api/tasks/${taskId}/part`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }).catch(() => null)
        if (res?.status === 401) {
            showToast(SESSION_EXPIRED_MESSAGE, 'error')
            redirectAfterSessionExpiry(router)
            return false
        }
        if (!res?.ok) {
            const data = await res?.json().catch(() => ({})) ?? {}
            showToast(data.error || t('failed_save_generic'), 'error')
            return false
        }
        showToast(done, 'success')
        router.refresh()
        return true
    }
}

/**
 * The card of someone taken off the task, on its page: where their part
 * stands, and, while it's open or sent back to them, a note and the button
 * that hands it in. Their costs are added in the form beside it, and saved
 * first when they hand it in (`saveCosts`), so none is left behind.
 */
export function FormerPartCard({ task, userId, saveCosts, unsavedCosts }: {
    task: any
    userId: string
    /** Saves the costs added in the form beside it; false if they weren't. */
    saveCosts: () => Promise<boolean>
    unsavedCosts: boolean
}) {
    const { t, locale } = useLanguage()
    const action = useBusyAction()
    const act = usePartAction(task.id)
    const [note, setNote] = useState('')
    const parts = partsOf(task.formerParts)
    const part: FormerPart | undefined = Object.prototype.hasOwnProperty.call(parts, userId) ? parts[userId] : undefined
    const names = new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' })
        .format((task.assignees ?? []).map((a: Person) => personName(a as any, locale)))
    const figures = partFigures(task, userId)
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const open = part?.status === 'OPEN' || part?.status === 'REJECTED'
    const badge = partBadge(part)

    const handIn = async () => {
        // The costs added and not saved yet go with it, saved first.
        if (unsavedCosts && !(await saveCosts())) return
        if (await act({ action: 'SUBMIT', ...(note.trim() ? { note: note.trim() } : {}) }, t('former_part_submitted_toast'))) setNote('')
    }

    const says = !part
        ? t('former_view_only')
        : part.status === 'OPEN'
            ? t('former_part_moved').replace('{names}', names)
            : part.status === 'REJECTED'
                ? t('former_part_returned').replace('{reason}', part.reason ?? '').replace('{names}', names)
                : part.status === 'SUBMITTED'
                    ? t('former_part_waiting')
                    : `${t('former_view_only')} ${t(part.closed ? 'former_part_closed' : 'former_part_approved')}`

    return (
        <Card tone={open ? 'waiting' : undefined} title={<span className="ui-title-with-badge">{t('former_part_title')}{badge && <StatusBadge tone={badge.tone}>{t(badge.key)}</StatusBadge>}</span>}>
            <div className="ui-form">
                <p className={part?.status === 'REJECTED' ? 'ui-hint ui-hint-waiting' : 'ui-hint'} role="status">{says}</p>
                <p className="ui-hint">
                    {t('former_part_check_ins').replace('{count}', num(figures.checkIns))}
                    {locale === 'ar' ? '، ' : ', '}
                    {t('former_part_costs').replace('{amount}', money(figures.spent))}
                </p>
                {part?.note && !open && <p className="ui-prose" dir="auto">{part.note}</p>}
                {open && (
                    <>
                        <Field label={t('former_part_note_label')}>{p => (
                            <TextArea {...p} name="part-note" dir="auto" rows={2} maxLength={TASK_NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} />
                        )}</Field>
                        <p className="ui-hint">{t('former_part_submit_hint')}</p>
                        <div className="ui-form-actions">
                            <Button variant="primary" icon={PaperPlaneTiltIcon} onClick={() => { void action.run('submit', handIn) }} disabled={action.running} busy={action.is('submit')}>
                                {t(part?.status === 'REJECTED' ? 'former_part_resubmit' : 'former_part_submit')}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </Card>
    )
}

/**
 * Everyone taken off the task, for whoever sees it: when they were, what they
 * did on it and where their part stands. Whoever may review a person's work
 * reviews a part handed in, or closes one not handed in, for them, but not
 * their own, nor, company-wide, on a task they're on or were on, as the
 * server refuses.
 */
export function FormerPeopleCard({ task, userId, onlyLedBy }: {
    task: any
    userId: string
    /** Someone who sees the task only as a removed person's leader: only those they lead are shown. */
    onlyLedBy?: string
}) {
    const { t, locale } = useLanguage()
    const { canFor, companyWide } = useCan()
    const [reviewing, setReviewing] = useState<Person | null>(null)
    const [closing, setClosing] = useState<Person | null>(null)
    const formers: Person[] = (task.formerAssignees ?? []).filter((person: Person) => !onlyLedBy || person.teamLeaderId === onlyLedBy)
    if (formers.length === 0) return null
    const parts = partsOf(task.formerParts)
    const partOf = (id: string): FormerPart | undefined => Object.prototype.hasOwnProperty.call(parts, id) ? parts[id] : undefined
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`
    const worksOnIt = [...(task.assignees ?? []), ...(task.formerAssignees ?? [])].some((someone: Person) => someone.id === userId)
    const mayDecide = (person: Person) => person.id !== userId
        && canFor('tasks.review', person.id, person.teamLeaderId ?? null)
        && !(companyWide('tasks.review') && worksOnIt)

    return (
        <Card title={t('former_people_title')}>
            <ul className="ui-rows" aria-label={t('former_people_title')}>
                {formers.map(person => {
                    const part = partOf(person.id)
                    const badge = partBadge(part)
                    const figures = partFigures(task, person.id)
                    const decides = !!part && mayDecide(person)
                    const left = t('former_people_left')
                    return (
                        <li key={person.id}>
                            <div className="ui-row">
                                <span className="ui-row-main">
                                    <span className="ui-item-title"><bdi>{personName(person as any, locale)}</bdi></span>
                                    <span className="ui-item-detail"><span>
                                        {part?.openedAt && <>{left.split('{date}')[0]}<SafeDate date={part.openedAt} locale={locale} />{left.split('{date}')[1]} · </>}
                                        {t('former_part_check_ins').replace('{count}', num(figures.checkIns))} · <span className="ui-num ui-nowrap">{money(figures.spent)}</span>
                                    </span></span>
                                    {part?.status === 'REJECTED' && part.reason && <span className="ui-item-detail"><span>{t('former_part_reason').replace('{reason}', part.reason)}</span></span>}
                                </span>
                                <span className="ui-row-end">
                                    {badge ? <StatusBadge tone={badge.tone}>{t(badge.key)}</StatusBadge> : <span className="ui-hint">{t('former_part_with_task')}</span>}
                                    {decides && part?.status === 'SUBMITTED' && <Button size="sm" onClick={() => setReviewing(person)}>{t('part_review_button')}</Button>}
                                    {decides && (part?.status === 'OPEN' || part?.status === 'REJECTED') && <Button size="sm" variant="quiet" onClick={() => setClosing(person)}>{t('part_close_button')}</Button>}
                                </span>
                            </div>
                        </li>
                    )
                })}
            </ul>
            {reviewing && <PartReviewDialog task={task} person={reviewing} part={partOf(reviewing.id)} onClose={() => setReviewing(null)} />}
            {closing && <PartCloseDialog task={task} person={closing} onClose={() => setClosing(null)} />}
        </Card>
    )
}

/** A part handed in: what's in it, then approve it, or send it back with a reason. */
function PartReviewDialog({ task, person, part, onClose }: { task: any; person: Person; part: FormerPart | undefined; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const action = useBusyAction()
    const act = usePartAction(task.id)
    const [returning, setReturning] = useState(false)
    const [reason, setReason] = useState('')
    const [reasonError, setReasonError] = useState('')
    const name = personName(person as any, locale)
    const figures = partFigures(task, person.id)
    const num = (n: number) => n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
    const money = (n: number) => `${n.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('egp')}`

    const approve = async () => { if (await act({ action: 'APPROVE', userId: person.id }, t('part_approved_toast'))) onClose() }
    const sendBack = async () => {
        if (!reason.trim()) { setReasonError(t('part_reason_needed')); return }
        if (await act({ action: 'REJECT', userId: person.id, reason: reason.trim() }, t('part_returned_toast'))) onClose()
    }

    return (
        <Dialog
            open
            onClose={() => { if (!action.running) onClose() }}
            title={t('part_review_title')}
            actions={returning ? <>
                <Button onClick={() => setReturning(false)} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="primary" icon={XIcon} onClick={() => { void action.run('reject', sendBack) }} disabled={action.running} busy={action.is('reject')}>{t('part_reject_confirm')}</Button>
            </> : <>
                <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
                <Button icon={XIcon} onClick={() => setReturning(true)} disabled={action.running}>{t('part_reject_button')}</Button>
                <Button variant="primary" icon={CheckIcon} onClick={() => { void action.run('approve', approve) }} disabled={action.running} busy={action.is('approve')}>{t('part_approve_button')}</Button>
            </>}
        >
            <p><bdi>{name}</bdi></p>
            <p className="ui-hint">
                {t('former_part_check_ins').replace('{count}', num(figures.checkIns))}
                {locale === 'ar' ? '، ' : ', '}
                {t('former_part_costs').replace('{amount}', money(figures.spent))}
            </p>
            {part?.note && <p className="ui-prose" dir="auto">{part.note}</p>}
            {returning
                ? <Field label={t('part_reason_label')} error={reasonError}>{p => (
                    <TextArea {...p} name="part-reason" dir="auto" rows={2} maxLength={EXTEND_REASON_MAX} value={reason} onChange={e => { setReasonError(''); setReason(e.target.value) }} />
                )}</Field>
                : <p className="ui-hint">{t('part_review_pay').replace('{amount}', money(figures.due)).replace('{name}', name)}</p>}
        </Dialog>
    )
}

/** A part not handed in, closed for them with what's recorded now. */
function PartCloseDialog({ task, person, onClose }: { task: any; person: Person; onClose: () => void }) {
    const { t, locale } = useLanguage()
    const action = useBusyAction()
    const act = usePartAction(task.id)
    const [note, setNote] = useState('')
    const name = personName(person as any, locale)

    const close = async () => { if (await act({ action: 'CLOSE', userId: person.id, ...(note.trim() ? { note: note.trim() } : {}) }, t('part_closed_toast'))) onClose() }

    return (
        <Dialog
            open
            onClose={() => { if (!action.running) onClose() }}
            title={t('part_close_title').replace('{name}', name)}
            actions={<>
                <Button onClick={onClose} disabled={action.running}>{t('cancel')}</Button>
                <Button variant="primary" icon={CheckIcon} onClick={() => { void action.run('close', close) }} disabled={action.running} busy={action.is('close')}>{t('part_close_confirm')}</Button>
            </>}
        >
            <p>{t('part_close_body').replace('{name}', name)}</p>
            <Field label={t('part_close_note')}>{p => (
                <TextArea {...p} name="part-close-note" dir="auto" rows={2} maxLength={TASK_NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} />
            )}</Field>
        </Dialog>
    )
}
