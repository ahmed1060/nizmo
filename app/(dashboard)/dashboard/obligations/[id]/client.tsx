'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowCounterClockwiseIcon, CalendarPlusIcon, CheckIcon, HourglassMediumIcon, PencilSimpleIcon, PushPinIcon, TrashIcon, UserSwitchIcon, XIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import SafeDate from '@/components/SafeDate'
import AssigneeChecklist, { type Assignable } from '@/components/forms/AssigneeChecklist'
import { peopleInOrder, personName, type PersonNames } from '@/lib/names'
import { Button, Card, Details, Dialog, DueDate, EmptyState, Field, FileChip, FileChips, FilePicker, Page, PageHeader, RowMenu, StatusBadge, TextArea, taskStatusTone, type MenuItem } from '@/components/ui'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import { RECURRENCE_STYLE } from '@/lib/recurrence'
import { countOf } from '@/lib/plural'
import { holdsTypedPoints, shownStatus, type RatingPage } from '@/lib/rating'
import WorkRating from '@/components/rating/WorkRating'
import { TASK_NOTE_MAX } from '@/lib/new-task'
import WorkHandInProgress from '@/components/WorkHandInProgress'
import { countsAsHandIn, latestHandIns, requiredAssigneeIds } from '@/lib/assignee-hand-ins'
import ReturnToProgressDialog from '@/components/ReturnToProgressDialog'
import { mayReopen, reopenDeadlineMode } from '@/lib/work-reopen'
import { useCan } from '@/lib/useCan'
import { assigneesUrl } from '@/lib/assignees-url'
import { useModules } from '@/lib/useModules'
import { returnPlace } from '@/lib/return-place'
import { useBusyAction } from '@/lib/useBusyAction'
import { fetchRetrying } from '@/lib/swr-fetcher'
import type { TranslationKey } from '@/lib/translations'
import { decidedByName } from '@/lib/decided-by'
import { clientName } from '@/lib/client-list'
import { useDeadlineClock } from '@/lib/useDeadlineClock'
import { listenForEmergencySave } from "@/lib/emergency-save"
import { useLive } from '@/components/LiveUpdates'
import { OBLIGATION_REASON_MAX, rejectionReasonOf } from '@/lib/obligation-reject'
import ObligationComments, { type ObligationCommentView, type ObligationHistoryView } from '@/components/obligations/ObligationComments'
import ExtendDeadlineDialog from '@/components/ExtendDeadlineDialog'
import { countingDeadline, handedInLate, HANDED_OR_DECIDED, mayExtend, redoDaysOf } from '@/lib/deadline-extension'
import RedoDays from '@/components/obligations/RedoDays'
import AskMoreTime from '@/components/obligations/AskMoreTime'
import { shownFileName } from '@/lib/file-kind'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { RATING_ANCHOR } from '@/lib/notice-target'
import { pickMaxBytes, pickMaxText, sendProblem, smallerFile } from '@/lib/smaller-file'

const FILE_TYPES = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx']
/** Done with: nothing more is handed in, and an assignee who was deleted no longer matters. */
const DECIDED = ['APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED']
/** Still being worked on, or handed in: open, so it can be moved to someone else. */
const OPEN = ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION']

type Attachment = { name?: string; url: string; uploadedById?: string; uploadedBy?: string; uploadedAt?: string }

/** Its files, from however they were saved: a list, one object, or a bare address from before. */
function attachmentsOf(saved: string | null | undefined): Attachment[] {
    if (!saved) return []
    try {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed)) return parsed.map(a => typeof a === 'string' ? { url: a } : a)
        if (parsed?.url) return [parsed]
        return []
    } catch {
        return saved.startsWith('http') ? [{ url: saved }] : []
    }
}

const fileName = (a: Attachment) => a.name || a.url.split('/').pop() || a.url

/** An address that isn't an obligation, or no longer is: said on a page with the way back. */
export function ObligationNotFound() {
    const { t } = useLanguage()
    const modules = useModules()
    return (
        <Page>
            <PageHeader title={modules.label('obligations')} back={{ href: '/dashboard/obligations', label: modules.label('obligations') }} />
            <div className="ui-panel">
                <EmptyState icon={PushPinIcon} title={t('obligation_not_found')} />
            </div>
        </Page>
    )
}

/**
 * An obligation's page (DESIGN.md §5.5): its header, with its status and a
 * manager's decision; its details; its files; and what its assignee hands in.
 */
export default function ObligationDetailClient({ obligation, now, userId, userName, creator, creatorUnknown, rating = null, comments = null, history = null, moreTimeAsked = false, mayEditDetails = false, editNote = null }: {
    obligation: any
    /** When the server drew it, so its deadline reads the same on the server and here. */
    now: number
    userId: string
    userName: string
    /** Who assigned it, their names in both languages (PR 415); none for a Super Admin or before it was kept. */
    creator: PersonNames | null
    creatorUnknown: boolean
    /** Its rating, as this person may see it (LATER_CHANGES_PLAN.md §7.6). */
    rating?: RatingPage | null
    /** Its comments, oldest first (LATER_CHANGES_PLAN.md §7.33, 33d-1); null, and no card, for whoever may not read them. */
    comments?: ObligationCommentView[] | null
    /** Its history (§7.33, 33d-2), in the same card; null shows comments only. */
    history?: ObligationHistoryView | null
    /** Whether one of this person's requests for more time on it waits (LATER_CHANGES_PLAN.md §7.34, 34b-1). */
    moreTimeAsked?: boolean
    mayEditDetails?: boolean
    /** Why the edit page sent it back: changed meanwhile, or decided and closed to edits. */
    editNote?: 'changed' | 'closed' | null
}) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const modules = useModules()
    const router = useRouter()
    // Changed elsewhere, it reads as it now is; the files picked and not yet
    // sent, and an open dialog, stay (REALTIME_PLAN.md, part 7; DESIGN.md §8).
    useLive('obligations', () => router.refresh())
    // A request for more time decided or withdrawn elsewhere changes what it offers (§7.34, 34b-1).
    useLive('requests', () => router.refresh())
    const action = useBusyAction()
    // From the role the page passed down, so the first paint is complete.
    // Someone without obligations.view acts on an obligation only as its
    // assignee. Deciding or deleting one you are assigned to is refused to a
    // company-wide approver or deleter (the self-approval rules in
    // ObligationService); a Team Leader does it for their team, their own
    // among them. Each action asks its own part of obligations.manage (PR 367).
    const { can, companyWide, scope } = useCan()
    const seesOthers = can('obligations.view')
    const canEdit = can('obligations.edit')
    // Moving it along, and taking off files someone else added, apart from
    // reassigning it since LATER_CHANGES_PLAN.md §7.33, 33c-1.
    const canMove = can('obligations.move')
    const teamReach = scope('obligations.view') === 'TEAM'
    const isOnIt = obligation.assignees?.some((a: any) => a.id === userId)
    // Handing it in is for whoever it's assigned to, whatever their role: a
    // Team Leader or an Admin given one hands it in too (LATER_CHANGES_PLAN.md
    // §7.14, PR 438).
    const working = !['PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(obligation.status)
    const ownRule = (permission: 'obligations.approve' | 'obligations.delete') => can(permission) && (scope(permission) === 'TEAM' || !isOnIt)
    const mayApproveThis = ownRule('obligations.approve')
    const mayDeleteThis = ownRule('obligations.delete')

    // Moved on at the deadline, so a page left open across it locks then (lib/useDeadlineClock.ts).
    // The date that counts: its extension once extended (LATER_CHANGES_PLAN.md §7.34, 34a-1).
    const deadlineAt = countingDeadline(obligation).getTime()
    const clock = useDeadlineClock(deadlineAt, now)
    const isOverdue = deadlineAt < clock && ['PENDING', 'IN_PROGRESS'].includes(obligation.status)
    // Past its deadline, whoever does it can't add to it any more, nor take
    // files off it, and is told to see whoever assigned it.
    const isUserAssignee = obligation.assignees?.some((a: any) => a.id === userId)
    const isRestrictedRole = !seesOthers || (teamReach && isUserAssignee)
    const locked = isRestrictedRole && isOverdue
    // Extending its deadline, once passed, for whoever holds it over this one (§7.34, 34a-1).
    const [handInNote, setHandInNote] = useState('')
    const uploadedFiles = useRef(new Map<File, { name: string; url: string; type: string; uploadedBy: string; uploadedById: string; uploadedAt: string }>())
    const ownHandInRecorded = countsAsHandIn(latestHandIns(obligation.assigneeHandIns).get(userId))
    // More than one person on it: each hands in their own part (§7.52 follow-up).
    const sharedWork = requiredAssigneeIds(obligation.assignees ?? []).length > 1
    const returnLabel = t(obligation.status === 'IN_PROGRESS' ? 'work_resubmission_action' : 'return_to_in_progress')
    const mayReturnToProgress = mayReopen(can, 'obligations.revert', obligation) && reopenDeadlineMode(obligation, clock) !== 'blocked'
    const mayExtendThis = can('obligations.extend')
        && (scope('obligations.extend') !== 'TEAM' || !!obligation.assignees?.some((a: any) => a.id === userId || a.teamLeaderId === userId))
        && mayExtend(obligation, new Date(clock))
    const [extending, setExtending] = useState(false)
    // Asking for more time, once passed, for its person holding the permission, while none of theirs waits (§7.34, 34b-1).
    const mayAskTime = can('obligations.ask_time') && !!isOnIt && !moreTimeAsked && mayExtend(obligation, new Date(clock))
    const [askingTime, setAskingTime] = useState(false)

    const [pendingFiles, setPendingFiles] = useState<File[]>([])
    const [sending, setSending] = useState<'DRAFT' | 'SUBMIT' | null>(null)
    const [deleting, setDeleting] = useState(false)
    const [reverting, setReverting] = useState(false)
    const [removing, setRemoving] = useState<Attachment | null>(null)
    const [reassigning, setReassigning] = useState(false)
    // Rejecting says why (LATER_CHANGES_PLAN.md §7.33, 33c-2).
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState('')
    // Days to redo it, rejected past its deadline: 3 unless changed (§7.34, 34a-3).
    const [redoDays, setRedoDays] = useState('3')

    const fail = useCallback(async (res: Response, fallback: string) => {
        if (res.status === 401) {
            showToast(SESSION_EXPIRED_MESSAGE, 'error')
            redirectAfterSessionExpiry(router)
            return
        }
        const data = await res.json().catch(() => ({}))
        showToast(data.error || fallback, 'error')
    }, [router, showToast])

    const handleUpload = useCallback(async (isDraft: boolean, isEmergency?: boolean) => {
        setSending(isDraft ? 'DRAFT' : 'SUBMIT')
        const uploadedAttachments: any[] = []
        const notSent: File[] = []
        let problem: string | null = null
        try {
            for (const file of pendingFiles) {
                const cached = uploadedFiles.current.get(file)
                if (cached) {
                    uploadedAttachments.push(cached)
                    continue
                }
                const sent = await smallerFile(file)
                const tooLarge = sendProblem(file, sent, t, locale)
                if (tooLarge) {
                    problem ??= tooLarge
                    notSent.push(file)
                    continue
                }
                const formData = new FormData()
                formData.append('file', sent)
                try {
                    // Emergency saves need this on the upload step too, not
                    // just the final PUT below: the server exempts POST
                    // /api/upload the same way when this header is present
                    // (see lib/api-utils.ts), or a suspended or banned user's
                    // attachment never makes it in though their status does.
                    const res = await fetch('/api/upload', {
                        method: 'POST',
                        headers: isEmergency ? { 'X-Emergency-Save': 'true' } : undefined,
                        body: formData
                    })
                    const result = await res.json()
                    if (result.success && result.data?.url) {
                        const attachment = {
                            name: sent.name,
                            url: result.data.url,
                            type: sent.type,
                            uploadedBy: userName,
                            uploadedById: userId,
                            uploadedAt: new Date().toISOString()
                        }
                        uploadedFiles.current.set(file, attachment)
                        uploadedAttachments.push(attachment)
                    } else {
                        notSent.push(file)
                    }
                } catch (err) {
                    console.error('Upload error', err)
                    notSent.push(file)
                }
            }

            if (!isDraft && notSent.length > 0) {
                showToast(problem ?? t('failed_upload_files'), 'error')
                return
            }

            const headers: Record<string, string> = { 'Content-Type': 'application/json' }
            if (isEmergency) headers['X-Emergency-Save'] = 'true'
            const res = await fetch(`/api/obligations/${obligation.id}`, {
                method: 'PUT',
                headers,
                body: JSON.stringify({
                    status: isDraft ? 'IN_PROGRESS' : 'PENDING_CONFIRMATION',
                    newAttachments: uploadedAttachments,
                    ...(!isDraft && { handInNote }),
                })
            })
            if (!res.ok) {
                await fail(res, t('failed_save_generic'))
                return
            }
            // A file that didn't go up stays, to be sent again.
            setPendingFiles(notSent)
            uploadedFiles.current.clear()
            if (!isDraft) setHandInNote('')
            const result = await res.json()
            router.refresh()
            if (notSent.length) showToast(problem ?? t('failed_upload_files'), 'error')
            else showToast(t(isDraft ? 'draft_saved_success'
                : result.data?.status === 'IN_PROGRESS' ? 'work_hand_in_recorded' : 'obligation_submitted_success'), 'success')
        } catch (error: any) {
            console.error('Update failed', error)
            showToast(error.message || t('failed_save_generic'), 'error')
        } finally {
            setSending(null)
        }
    }, [pendingFiles, handInNote, obligation.id, router, t, locale, userId, userName, fail, showToast, setPendingFiles])

    useEffect(() => listenForEmergencySave(async () => {
        if (isOnIt && working) await handleUpload(true, true)
    }), [isOnIt, working, handleUpload])

    const attachments = attachmentsOf(obligation.attachments)
    // Taking a file off is for whoever edits it: their own files, or
    // anyone's for those who edit company-wide.
    const mayRemove = (att: Attachment) => !locked && canMove && (att.uploadedById === userId || companyWide('obligations.move'))

    const handleRemoveAttachment = async (gone: Attachment) => {
        try {
            const res = await fetch(`/api/obligations/${obligation.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ attachments: attachmentsOf(obligation.attachments).filter(a => a.url !== gone.url) })
            })
            if (!res.ok) return fail(res, t('failed_save_generic'))
            setRemoving(null)
            router.refresh()
            showToast(t('obligation_file_removed'), 'success')
        } catch (error) {
            console.error('Failed to remove attachment', error)
            showToast(t('failed_save_generic'), 'error')
        }
    }

    const handleFiles = (files: File[]) => {
        const fits: File[] = []
        for (const file of files) {
            const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase()
            if (file.size > pickMaxBytes(file)) showToast(t('obligation_file_too_large').replace('{name}', shownFileName(file.name)).replace('{max}', pickMaxText(file, locale)), 'error')
            else if (!FILE_TYPES.includes(ext)) showToast(t('obligation_file_wrong_type').replace('{name}', shownFileName(file.name)), 'error')
            else fits.push(file)
        }
        setPendingFiles(prev => [...prev, ...fits])
        return fits
    }

    // Before its deadline, rejecting sends it back to be done again; past it, it stays rejected.
    const sendsBack = deadlineAt > clock
    // Past it, days that fit, or none; with days, it's sent back too (34a-3).
    const redoOk = sendsBack || redoDaysOf(redoDays) !== null
    const backAgain = sendsBack || !!redoDaysOf(redoDays)?.days
    const decide = async (status: 'APPROVED' | 'REJECTED') => {
        try {
            const res = await fetch(`/api/obligations/${obligation.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(status === 'REJECTED' ? { status, rejectionReason: reason, ...(sendsBack ? {} : { redoDays }) } : { status })
            })
            if (!res.ok) return fail(res, t('failed_save_generic'))
            setRejecting(false)
            setReason('')
            setRedoDays('3')
            router.refresh()
            showToast(t(status === 'APPROVED' ? 'obligation_approved_success' : backAgain ? 'obligation_sent_back_success' : 'obligation_rejected_success'), 'success')
        } catch (error) {
            console.error(error)
            showToast(t('failed_save_generic'), 'error')
        }
    }
    const handleApprove = () => decide('APPROVED')
    const reasonOk = !!rejectionReasonOf(reason)
    const handleReject = () => decide('REJECTED')

    const handleDelete = async () => {
        try {
            const res = await fetch(`/api/obligations/${obligation.id}`, { method: 'DELETE' })
            if (!res.ok) return fail(res, t('failed_save_generic'))
            router.push(returnPlace('/dashboard/obligations'))
            router.refresh()
        } catch (error: any) {
            console.error('Delete error:', error)
            showToast(error.message || t('failed_save_generic'), 'error')
        }
    }

    // Who it can be handed to, asked for when Reassign opens: undefined
    // while they load, null if they couldn't be.
    const [loaded, setLoaded] = useState<Assignable[] | null | undefined>(undefined)
    const [tries, setTries] = useState(0)
    const [retrying, setRetrying] = useState(false)
    const [newAssigneeIds, setNewAssigneeIds] = useState<string[]>(obligation.assignees?.map((a: any) => a.id) || [])
    // The names-only list for reassigning, in the obligation's company:
    // already who the server accepts, so nobody is filtered out here, and no
    // See employees is needed (PR 371).
    useEffect(() => {
        if (!reassigning) return
        fetchRetrying(assigneesUrl('obligations.edit', obligation.companyId))
            .then(res => {
                if (!res.ok) throw new Error(`Couldn't load the people (${res.status})`)
                return res.json()
            })
            .then(result => setLoaded(Array.isArray(result?.data) ? result.data : []))
            .catch(() => setLoaded(null))
            .finally(() => setRetrying(false))
    }, [reassigning, tries, obligation.companyId])
    // In the page's order (PR 412).
    const people = loaded && peopleInOrder(loaded, locale)

    const handleReassign = async () => {
        if (newAssigneeIds.length === 0) return
        try {
            const res = await fetch(`/api/obligations/${obligation.id}`, {
                method: 'PUT',
                body: JSON.stringify({ assigneeIds: newAssigneeIds }),
                headers: { 'Content-Type': 'application/json' }
            })
            if (!res.ok) return fail(res, t('failed_save_generic'))
            setReassigning(false)
            router.refresh()
            showToast(t('obligation_reassigned'), 'success')
        } catch (error) {
            console.error('Reassign error', error)
            showToast(t('failed_save_generic'), 'error')
        }
    }

    // Someone it was for was deleted, and a manager settles it as done.
    const handleForceComplete = async () => {
        try {
            const res = await fetch(`/api/obligations/${obligation.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'COMPLETED' })
            })
            if (!res.ok) return fail(res, t('failed_save_generic'))
            router.refresh()
            showToast(t('obligation_completed_success'), 'success')
        } catch (error) {
            console.error(error)
            showToast(t('failed_save_generic'), 'error')
        }
    }

    const recurrence = obligation.recurrence ? RECURRENCE_STYLE[obligation.recurrence] : undefined
    // As the lists show it, completed without the rating its company asks for.
    const status = shownStatus(obligation, obligation.company?.obligationRatingOptional)
    const decidedBy = DECIDED.includes(obligation.status) && obligation.lastStatusUpdateBy
        ? t('list_status_by').replace('{name}', decidedByName(obligation.lastStatusUpdateBy, locale))
        : undefined
    // Each in the page's language, or the one they have (PR 415).
    const names = (obligation.assignees ?? []).map((a: any) => personName(a, locale))
    const creatorName = creator && personName(creator, locale)
    const deleted = (obligation.assignees ?? []).filter((a: any) => a.status === 'DELETED')
    // Why it was last rejected, shown until it's approved (LATER_CHANGES_PLAN.md §7.33, 33c-2).
    const handedIn = obligation.handedInAt && HANDED_OR_DECIDED.includes(obligation.status) ? obligation.handedInAt : null
    const rejection = obligation.rejectionReason && obligation.rejectedAt && ['PENDING', 'IN_PROGRESS', 'PENDING_CONFIRMATION', 'REJECTED'].includes(obligation.status)
        ? { reason: obligation.rejectionReason as string, at: obligation.rejectedAt }
        : null
    const rejectedByName = obligation.rejectedBy ? personName(obligation.rejectedBy, locale) : null

    const reviewing = mayApproveThis && obligation.status === 'PENDING_CONFIRMATION'
    const showReturnInHeader = ['PENDING_CONFIRMATION', 'IN_PROGRESS'].includes(obligation.status) && mayReturnToProgress
    const menu: MenuItem[] = [
        ...(mayEditDetails ? [{
            key: 'edit-details', icon: PencilSimpleIcon, label: t('edit_obligation'),
            href: `/dashboard/obligations/${obligation.id}/edit`,
        }] : []),
        // Moved to someone else while it's open, for whoever edits obligations,
        // so an owner's can be moved first (LATER_CHANGES_PLAN.md §7.3, step
        // 3b2, PR 428). A finished one isn't: it would rewrite who did it, and
        // move the points it earned.
        ...(canEdit && OPEN.includes(obligation.status)
            ? [{ key: 'reassign', icon: UserSwitchIcon, label: t('reassign_button'), onSelect: () => setReassigning(true) }]
            : []),
        ...(mayReturnToProgress && !showReturnInHeader
            ? [{ key: 'revert', icon: ArrowCounterClockwiseIcon, label: returnLabel, onSelect: () => setReverting(true) }]
            : []),
        ...(mayDeleteThis
            ? [{ key: 'delete', icon: TrashIcon, label: t('delete_obligation_button'), danger: true, onSelect: () => setDeleting(true) }]
            : []),
    ]

    return (
        <Page>
            <PageHeader
                title={(
                    <span className="ui-title-with-badge">
                        <bdi>{obligation.title}</bdi>
                        <StatusBadge tone={taskStatusTone(status)}>{t(`status_${status.toLowerCase()}` as TranslationKey)}</StatusBadge>
                    </span>
                )}
                subtitle={decidedBy}
                back={{ href: '/dashboard/obligations', label: modules.label('obligations') }}
                // Handed in: the manager's decision.
                action={(reviewing || showReturnInHeader) && (
                    <>
                        {showReturnInHeader && <Button icon={ArrowCounterClockwiseIcon} onClick={() => setReverting(true)} disabled={action.running}>{returnLabel}</Button>}
                        {reviewing && <>
                            <Button icon={XIcon} onClick={() => setRejecting(true)} disabled={action.running}>{t('reject_button')}</Button>
                            <Button variant="primary" icon={CheckIcon} onClick={() => action.run('approve', handleApprove)} disabled={action.running} busy={action.is('approve')}>{t('approve_button')}</Button>
                        </>}
                    </>
                )}
            />

            <WorkHandInProgress people={obligation.assignees} saved={obligation.assigneeHandIns} status={obligation.status} />

            {/* Its rating, at the top while it's awaited, and the ratings once given (LATER_CHANGES_PLAN.md §7.6). */}
            {editNote && <p className="ui-hint" role="status">{t(editNote === 'closed' ? 'obligation_edit_closed' : 'obligation_edit_changed')}</p>}
            {/* Wrapped so a rating notice can open the page on it (lib/notice-target.ts, ratingCard). */}
            <div id={`${RATING_ANCHOR}${obligation.id}`} className="ui-rating-anchor">
                <WorkRating kind="OBLIGATION" workId={obligation.id} people={obligation.assignees ?? []} page={rating} handedIn={{ at: obligation.handedInAt ?? null, deadline: obligation.deadline }} />
            </div>

            {/* Someone it's for was deleted: a manager settles it. */}
            {deleted.length > 0 && (canEdit || canMove) && !DECIDED.includes(obligation.status) && (
                <Card title={t('assignee_deleted_alert')}>
                    <p>{t('obligation_assignee_deleted_msg').replace('{name}', deleted.map((a: any) => personName(a, locale)).join(locale === 'ar' ? '، ' : ', '))}</p>
                    <div className="ui-form-actions">
                        {canEdit && <Button variant="primary" icon={UserSwitchIcon} onClick={() => setReassigning(true)}>{t('reassign_button')}</Button>}
                        {canMove && <Button variant={canEdit ? undefined : 'primary'} icon={CheckIcon} onClick={() => action.run('complete', handleForceComplete)} disabled={action.running} busy={action.is('complete')}>{t('mark_as_completed')}</Button>}
                        {mayDeleteThis && <Button icon={TrashIcon} onClick={() => setDeleting(true)}>{t('delete_obligation_button')}</Button>}
                    </div>
                </Card>
            )}

            <Card
                title={t('obligation_details')}
                actions={(mayExtendThis || mayAskTime || menu.length > 0) && (
                    // Together at the end, beside each other, not spread across the head.
                    <div className="ui-card-actions">
                        {mayExtendThis && <Button size="sm" variant="quiet" icon={CalendarPlusIcon} onClick={() => setExtending(true)}>{t('obligation_extend_button')}</Button>}
                        {mayAskTime && <Button size="sm" variant="quiet" icon={HourglassMediumIcon} onClick={() => setAskingTime(true)}>{t('more_time_ask_button')}</Button>}
                        {menu.length > 0 && <RowMenu label={t('ui_more_actions_for').replace('{name}', obligation.title)} tooltip={t('ui_more_actions')} items={menu} />}
                    </div>
                )}
            >
                {obligation.description && <p className="ui-prose" dir="auto">{obligation.description}</p>}
                {moreTimeAsked && <p className="ui-hint ui-hint-waiting" role="status">{t('more_time_waiting')}</p>}
                <Details items={[
                    // Its client first, as a task's place is (LATER_CHANGES_PLAN.md §7.7, 7a).
                    ...(obligation.client ? [{ label: t('client_label'), value: <bdi>{clientName(obligation.client, locale)}</bdi> }] : []),
                    { label: t('assigned_by'), value: creatorName ? <bdi>{creatorName}</bdi> : creatorUnknown ? t('assigned_by_unknown') : t('role_super_admin') },
                    // As set, and its extension beside it (§7.34, 34a-1).
                    // Only the date that counts is held on one line, with its overdue mark; the line may wrap between the two.
                    { label: t('deadline_label'), value: obligation.extendedTo ? <>
                        <SafeDate date={obligation.deadline} locale={locale} showTime />
                        {locale === 'ar' ? ' ' : ', '}{t('obligation_deadline_extended_to').split('{date}')[0]}<DueDate overdue={isOverdue}><SafeDate date={obligation.extendedTo} locale={locale} showTime /></DueDate>{t('obligation_deadline_extended_to').split('{date}')[1]}
                    </> : <DueDate overdue={isOverdue}><SafeDate date={obligation.deadline} locale={locale} showTime /></DueDate> },
                    // When it was handed in, while it's handed in or decided; late, after its deadline as set (§7.34, 34a-3).
                    ...(handedIn ? [{ label: t('handed_in_label'), value: <><SafeDate date={handedIn} locale={locale} showTime />{handedInLate(obligation) && <>{locale === 'ar' ? '، ' : ', '}<span className="ui-hint-waiting">{t('handed_in_late')}</span></>}</> }] : []),
                    ...(recurrence ? [{ label: t('recurrence_label'), value: obligation.repeatStoppedAt ? t('recurrence_stopped').replace('{often}', t(recurrence.labelKey as TranslationKey)) : t(recurrence.labelKey as TranslationKey) }] : []),
                    // Its points as they were typed, for work approved before ratings came in; rated work's are its ratings (§7.6).
                    ...(holdsTypedPoints(obligation.status, !!obligation.ratingDue) ? [{ label: t('points_label_plural'), value: countOf(t, locale, obligation.difficulty ?? 0, 'pts') }] : []),
                    { label: t('assignees_label'), value: <bdi>{new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(names)}</bdi> },
                    // Who rejected it, when and why, until it's approved (§7.33, 33c-2).
                    ...(rejection ? [
                        { label: t('obligation_rejected_label'), value: <>{rejectedByName && <><bdi>{rejectedByName}</bdi>{locale === 'ar' ? '، ' : ', '}</>}<SafeDate date={rejection.at} locale={locale} /></> },
                        { label: t('obligation_reject_reason'), value: <bdi className="ui-error">{rejection.reason}</bdi> },
                    ] : []),
                ]} />
            </Card>

            <Card title={t('attachments_label')}>
                {attachments.length > 0
                    ? (
                        <FileChips label={t('attachments_label')}>
                            {attachments.map(att => (
                                <FileChip key={att.url} name={fileName(att)} href={att.url} by={att.uploadedBy} on={att.uploadedAt} onRemove={mayRemove(att) ? () => setRemoving(att) : undefined} />
                            ))}
                        </FileChips>
                    )
                    : <p className="ui-hint">{t('no_attachments_msg')}</p>}
            </Card>

            {/* What its assignee hands in, while they're working on it. */}
            {isOnIt && working && !ownHandInRecorded && (
                <Card title={t(sharedWork ? 'work_hand_in_your_part' : 'obligation_your_submission')}>
                    <div className="ui-form">
                        {sharedWork && <p className="ui-hint">{t('obligation_hand_in_your_part_body')}</p>}
                        {rejection && <p className="ui-error" role="status">{t('obligation_sent_back_msg')}</p>}
                        {locked && <p className="ui-error" role="status">{t('overdue_obligation_alert_msg')}</p>}
                        <FilePicker label={t('ui_attach_files')} hint={t('obligation_files_hint')} accept={FILE_TYPES.join(',')} onFiles={handleFiles} disabled={locked || sending !== null} />
                        {pendingFiles.length > 0 && (
                            <FileChips label={t('ui_attach_files')}>
                                {pendingFiles.map((file, i) => (
                                    <FileChip key={`${file.name}-${i}`} name={file.name} size={file.size} onRemove={locked || sending ? undefined : () => setPendingFiles(prev => prev.filter((_, at) => at !== i))} />
                                ))}
                            </FileChips>
                        )}
                        <Field label={t('work_hand_in_note')} hint={sharedWork ? t('work_hand_in_note_hint') : undefined}>
                            {props => <TextArea {...props} value={handInNote} rows={3} maxLength={TASK_NOTE_MAX} disabled={sending !== null}
                                onChange={event => setHandInNote(event.target.value)} />}
                        </Field>
                        <div className="ui-form-actions">
                            <Button variant="primary" onClick={() => handleUpload(false)} disabled={sending !== null} busy={sending === 'SUBMIT'}>
                                {sending === 'SUBMIT' ? t('submitting_obligation') : t(sharedWork ? 'work_hand_in_my_part' : 'submit_obligation')}
                            </Button>
                            <Button onClick={() => handleUpload(true)} disabled={locked || sending !== null} busy={sending === 'DRAFT'}>
                                {sending === 'DRAFT' ? t('saving') : t('save_draft_obligation_button')}
                            </Button>
                        </div>
                    </div>
                </Card>
            )}

            {/* Handed in or done with: its assignee is told where it stands. */}
            {isOnIt && !working && obligation.status !== 'REJECTED' && (
                <Card title={t('obligation_your_submission')}>
                    <p className="ui-hint">{obligation.status === 'PENDING_CONFIRMATION' ? t('pending_confirmation_msg') : t('obligation_finalized_msg')}</p>
                </Card>
            )}

            {/* Rejected past its deadline: it can't be handed in again (§7.34 will give it days). */}
            {isOnIt && obligation.status === 'REJECTED' && rejection && (
                <Card title={t('obligation_your_submission')}>
                    <p className="ui-error">{t('obligation_rejected_late_msg')}</p>
                </Card>
            )}

            {/* Its comments and history, at the end of its page (§7.33, 33d). */}
            {comments && <ObligationComments obligationId={obligation.id} comments={comments} history={history} userId={userId} />}

            <Dialog
                open={rejecting}
                onClose={() => { if (!action.running) setRejecting(false) }}
                title={t('obligation_reject_title')}
                actions={<>
                    <Button onClick={() => setRejecting(false)} disabled={action.running}>{t('cancel')}</Button>
                    <Button variant="danger" busy={action.is('reject')} aria-disabled={!reasonOk || !redoOk || undefined}
                        onClick={() => { if (reasonOk && redoOk) void action.run('reject', handleReject) }}>
                        {t('reject_button')}
                    </Button>
                </>}
            >
                <div className="ui-dialog-body">
                    <Field label={t('obligation_reject_reason')} hint={t('obligation_reject_reason_hint').replace('{names}', new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(names))}>{p => (
                        <TextArea {...p} name="reason" autoComplete="off" rows={3} maxLength={OBLIGATION_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} autoFocus />
                    )}</Field>
                    {sendsBack && <p className="ui-hint">{t('obligation_reject_back')}</p>}
                    {!sendsBack && <RedoDays item={obligation} timeZone={obligation.company?.timezone || DEFAULT_TIME_ZONE} now={clock} value={redoDays} onChange={setRedoDays} />}
                </div>
            </Dialog>

            <Dialog
                open={deleting}
                onClose={() => setDeleting(false)}
                title={t('delete_obligation_title')}
                actions={<>
                    <Button onClick={() => setDeleting(false)}>{t('cancel')}</Button>
                    <Button variant="danger" onClick={() => action.run('delete', handleDelete)} disabled={action.running} busy={action.is('delete')}>{t('delete')}</Button>
                </>}
            >
                <p>{t('delete_obligation_warning')}</p>
            </Dialog>

            <Dialog
                open={removing !== null}
                onClose={() => setRemoving(null)}
                title={removing ? t('ui_remove_file').replace('{name}', shownFileName(fileName(removing))) : ''}
                actions={<>
                    <Button onClick={() => setRemoving(null)}>{t('cancel')}</Button>
                    <Button variant="danger" onClick={() => removing && action.run('remove-file', () => handleRemoveAttachment(removing))} disabled={action.running} busy={action.is('remove-file')}>{t('remove')}</Button>
                </>}
            >
                <p>{t('obligation_remove_file_body')}</p>
            </Dialog>

            {mayReturnToProgress && reverting && <ReturnToProgressDialog kind="obligation" item={obligation}
                revertUrl={() => `/api/obligations/${obligation.id}/revert`} timeZone={obligation.company?.timezone || DEFAULT_TIME_ZONE}
                onClose={() => setReverting(false)} />}
            {/* Drawn only while open, so it reads the clock as it opens (review on PR 477). */}
            {mayAskTime && askingTime && (
                <AskMoreTime item={obligation} askUrl={() => `/api/obligations/${obligation.id}/more-time`} timeZone={obligation.company?.timezone || DEFAULT_TIME_ZONE}
                    now={clock} open={askingTime} onClose={() => setAskingTime(false)} />
            )}
            {mayExtendThis && extending && (
                <ExtendDeadlineDialog item={obligation} endpoint={() => `/api/obligations/${obligation.id}/extend`} timeZone={obligation.company?.timezone || DEFAULT_TIME_ZONE}
                    now={clock} open={extending} onClose={() => setExtending(false)} />
            )}

            <Dialog
                open={reassigning}
                onClose={() => setReassigning(false)}
                title={t('reassign_button')}
                actions={<>
                    <Button onClick={() => setReassigning(false)}>{t('cancel')}</Button>
                    <Button variant="primary" onClick={() => action.run('reassign', handleReassign)} disabled={newAssigneeIds.length === 0 || action.running} busy={action.is('reassign')}>{t('reassign_button')}</Button>
                </>}
            >
                <p>{t('obligation_reassign_msg')}</p>
                <AssigneeChecklist
                    people={people}
                    value={newAssigneeIds}
                    onChange={setNewAssigneeIds}
                    onRetry={() => { setRetrying(true); setTries(n => n + 1) }}
                    retrying={retrying}
                />
            </Dialog>
        </Page>
    )
}

