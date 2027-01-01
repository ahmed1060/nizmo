'use client'
import { Fragment, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowCounterClockwiseIcon, CalendarPlusIcon, CheckIcon, CheckSquareIcon, HourglassMediumIcon, PencilSimpleIcon, TrashIcon, UserSwitchIcon, XIcon } from '@phosphor-icons/react/ssr'
// Its dates once the browser has the page: drawn on the server, they came out in its time zone.
import SafeDate from '@/components/SafeDate'
import DiffViewer from '@/components/DiffViewer'
import { useToast } from '@/context/ToastContext'
import { useLanguage } from '@/context/LanguageContext'
import TaskCostsSection from '@/components/TaskCostsSection'
import TaskLocationHistorySection from '@/components/TaskLocationHistorySection'
import TaskSubmissionForm from '@/components/TaskSubmissionForm'
import { FormerPartCard, FormerPeopleCard } from '@/components/TaskFormerParts'
import { partTakesCosts } from '@/lib/former-parts'
import TaskEditDetailsModal from '@/components/TaskEditDetailsModal'
import TaskTransferModal, { type TransferChoices } from '@/components/TaskTransferModal'
import TaskConfirmModals from '@/components/TaskConfirmModals'
import type { Assignable } from '@/components/forms/AssigneeChecklist'
import { peopleInOrder, personName, type PersonNames } from '@/lib/names'
import { clientName } from '@/lib/client-list'
import { Button, Card, Details, Dialog, DueDate, EmptyState, FileChip, FileChips, Page, PageHeader, RowMenu, StatusBadge, taskStatusTone, type MenuItem, type PickedName } from '@/components/ui'
import { SESSION_EXPIRED_MESSAGE, redirectAfterSessionExpiry } from '@/lib/session-expired'
import SectionBoundary from '@/components/SectionBoundary'
import { useAdjustOnChange } from '@/lib/useAdjustOnChange'
import { listenForEmergencySave } from '@/lib/emergency-save'
import WorkHandInProgress from '@/components/WorkHandInProgress'
import { countsAsHandIn, latestHandIns, requiredAssigneeIds } from '@/lib/assignee-hand-ins'
import ReturnToProgressDialog from '@/components/ReturnToProgressDialog'
import { hasPaidTaskCosts, mayReopen, reopenDeadlineMode } from '@/lib/work-reopen'
import { useCan } from '@/lib/useCan'
import { assigneesUrl } from '@/lib/assignees-url'
import { useModules } from '@/lib/useModules'
import { returnPlace } from '@/lib/return-place'
import { useBusyAction } from '@/lib/useBusyAction'
import { useDeadlineClock } from '@/lib/useDeadlineClock'
import { fetchRetrying } from '@/lib/swr-fetcher'
import { decidedByName } from '@/lib/decided-by'
import { logAuthor } from '@/lib/task-authors'
import { countOf } from '@/lib/plural'
import { holdsTypedPoints, isApproved, shownStatus, type RatingPage } from '@/lib/rating'
import WorkRating from '@/components/rating/WorkRating'
import { locationLabel } from '@/lib/locations'
import { parseTaskLocation } from '@/lib/task-place'
import { googleMapsLink } from '@/lib/attendance/geo'
import { RECEIPT_ACCEPT, RECEIPTS_FOLDER } from '@/lib/task-costs'
import type { TranslationKey } from '@/lib/translations'
import ExtendDeadlineDialog from '@/components/ExtendDeadlineDialog'
import AskMoreTime from '@/components/obligations/AskMoreTime'
import { countingDeadline, handedInLate, HANDED_OR_DECIDED, mayExtend } from '@/lib/deadline-extension'
import { taskReferenceMoney } from '@/lib/task-request-values'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { RATING_ANCHOR } from '@/lib/notice-target'
import { nameOr, shownFileName } from '@/lib/file-kind'
import { FinishRenewalDialog, type RenewalChoiceSent } from '@/components/records/RenewalDocument'
import { fileToSend, pickMaxBytes, pickMaxText, smallerFile } from '@/lib/smaller-file'
import { taskLocationSigns, type AppSigns } from '@/lib/mobile/task-location'
import type { LocationMark } from '@/lib/task-location-flags'

/** Done with: decided, and nothing more is handed in. */
const DECIDED = ['APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED']

// Transfer task's refusals over the cash advance money held for the task, in the page's language (CLIENTS_PLAN.md §7.9, 7h).
const TRANSFER_REFUSALS: Record<string, TranslationKey> = {
    TRANSFER_HELD_RECEIVER_REQUIRED: 'transfer_held_receiver_required',
    TRANSFER_HELD_RECEIVER_INVALID: 'transfer_held_receiver_invalid',
}

/** An address that isn't a task, or no longer is: said on a page with the way back. */
export function TaskNotFound() {
    const { t } = useLanguage()
    const modules = useModules()
    return (
        <Page>
            <PageHeader title={modules.label('tasks')} back={{ href: '/dashboard/tasks', label: modules.label('tasks') }} />
            <div className="ui-panel">
                <EmptyState icon={CheckSquareIcon} title={t('task_not_found')} />
            </div>
        </Page>
    )
}

/**
 * A task's page (DESIGN.md §5.5): its header, with its status and a manager's
 * decision; what needs saying about it; its details, notes and files; then
 * its costs, location history and what its assignee hands in.
 */
export default function TaskDetailClient({ task: initialTask, now, userRole, userId, creator, isRestricted, isFormer = false, costNamesFromList = false, rating = null, moreTimeAsked = false, authorsAr, locationMarks = null, nested }: {
    task: any
    /** When the server drew it, so its deadline reads the same on the server and here. */
    now: number
    userRole: string
    userId: string
    /** Who assigned it, their names in both languages (PR 413); none for a Super Admin. */
    creator: PersonNames | null
    currentUserName: string
    isRestricted: boolean
    /** Taken off it in a transfer: they hand in their part here, and add costs to it while it's open (task transfer in place). */
    isFormer?: boolean
    /** Its company names costs from the saved list only (CLIENTS_PLAN.md §6.9). */
    costNamesFromList?: boolean
    /** Its rating, as this person may see it (LATER_CHANGES_PLAN.md §7.6). */
    rating?: RatingPage | null
    /** One of this person's requests for more time on it waits (§7.34, 34b-2). */
    moreTimeAsked?: boolean
    /** The Arabic names of whoever wrote its log, by their ids (LATER_CHANGES_PLAN.md §3.1, step 8s). */
    authorsAr?: Record<string, string>
    /** One mark for each of its locations (LATER_CHANGES_PLAN.md §7.83), for whoever reviews it; null while they're hidden. */
    locationMarks?: Record<string, LocationMark> | null
    nested?: { finished: boolean; originalHref?: string; original: boolean }
}) {
    const { t, locale } = useLanguage()
    const modules = useModules()

    // Parse member costs and payment status
    const getMemberCosts = (taskObj: any) => {
        if (!taskObj.memberCosts) return {}
        try {
            return typeof taskObj.memberCosts === 'string' ? JSON.parse(taskObj.memberCosts) : taskObj.memberCosts
        } catch (e) { console.error('[MEMBER_COSTS_PARSE_FAIL]', e); return {} }
    }
    const getMemberPaymentStatus = (taskObj: any) => {
        if (!taskObj.memberPaymentStatus) return {}
        try {
            return typeof taskObj.memberPaymentStatus === 'string' ? JSON.parse(taskObj.memberPaymentStatus) : taskObj.memberPaymentStatus
        } catch (e) { console.error('[MEMBER_PAYMENT_STATUS_PARSE_FAIL]', e); return {} }
    }
    const attachmentsOf = (src: any): any[] => Array.isArray(src.attachments) ? src.attachments : []
    // What the edit dialog changes, and only that: who it's assigned to and
    // its files are changed elsewhere, and kept here while the dialog was
    // open, they'd undo a transfer or drop a file added meanwhile.
    const editFormFrom = (src: any) => ({
        title: src.title,
        // The name its title was picked as (CLIENTS_PLAN.md §5.5).
        titleEntryId: (src.titleEntryId ?? null) as string | null,
        description: src.description,
        deadline: src.deadline,
        clientId: src.clientId ?? '',
        locationId: src.locationId ?? '',
    })
    // Where it's done: its location as it is now, or, from before locations,
    // the text it was given. Its client in the page's language (PR 413).
    const placeOf = (src: any): { name: string; link: string; ofClient: boolean } => src.place
        ? {
            name: locationLabel(src.place.name, src.place.client ? clientName(src.place.client, locale) : undefined),
            link: src.place.latitude !== null && src.place.longitude !== null ? googleMapsLink(src.place.latitude, src.place.longitude) : '',
            ofClient: !!src.place.client,
        }
        : { ...parseTaskLocation(src.location || ''), ofClient: false }
    const [task, setTask] = useState(initialTask)
    const reimbursements = (task.costs ?? []).filter((cost: { reimbursement?: unknown }) => Boolean(cost.reimbursement))
    const hasReimbursements = reimbursements.length > 0
    const hasPaidCosts = hasReimbursements || task.paymentStatus === 'PAID' || Object.values(getMemberPaymentStatus(task) ?? {}).includes('PAID')

    // From the role the page passed down, so the first paint is complete.
    // Someone without tasks.view acts on a task only as one of its assignees.
    const { can, scope } = useCan()
    const seesOthersTasks = can('tasks.view')
    const teamReach = scope('tasks.view') === 'TEAM'
    const canTransfer = can('tasks.transfer')
    const isOnTask = task.assignees?.some((a: any) => a.id === userId)
    // Editing, deleting and reviewing a task you are assigned to is refused to
    // a company-wide manager — that would be judging your own work (the
    // self-review and self-deletion rules in TaskService). A Team Leader
    // manages their team's tasks, their own among them.
    const mayManage = (permission: 'tasks.edit' | 'tasks.delete' | 'tasks.review') =>
        can(permission) && (scope(permission) === 'TEAM' || !isOnTask)
    const [existingAttachments, setExistingAttachments] = useState<any[]>(() => attachmentsOf(initialTask))
    const [note, setNote] = useState('')
    const [cost, setCost] = useState('')
    // A cost's name as typed, and the name it was picked as from the list (CLIENTS_PLAN.md §5).
    const [costName, setCostName] = useState<PickedName>({ text: '', entryId: null })
    // The next cost's receipt photo (CLIENTS_PLAN.md §6.2), and those already
    // uploaded, so a save tried again doesn't upload them again.
    const [costReceipt, setCostReceipt] = useState<File | null>(null)
    const uploadedReceipts = useRef(new Map<File, string>())
    const uploadedFiles = useRef(new Map<File, string>())
    const [location, setLocation] = useState('')
    // What the app said of that location, should its save fail and a later one send it (LATER_CHANGES_PLAN.md §7.83).
    const appSigns = useRef<AppSigns | null>(null)
    const [locationStatus, setLocationStatus] = useState('')
    const [uploading, setUploading] = useState(false)
    const [loadingType, setLoadingType] = useState<'DRAFT' | 'SUBMIT' | null>(null)
    const [capturingLocation, setCapturingLocation] = useState(false)
    const [pendingFiles, setPendingFiles] = useState<File[]>([])
    const [costEntries, setCostEntries] = useState<any[]>([])
    const [transferAssigneeIds, setTransferAssigneeIds] = useState<string[]>([])
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false)
    const [transferring, setTransferring] = useState(false)
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
    const [showRevertConfirm, setShowRevertConfirm] = useState(false)
    const [isEditing, setIsEditing] = useState(false)
    const [editForm, setEditForm] = useState(() => editFormFrom(initialTask))
    const [editFieldErrors, setEditFieldErrors] = useState({ title: '', description: '', locationId: '' })
    const [isReviewModalOpen, setIsReviewModalOpen] = useState(false)
    const [reviewAction, setReviewAction] = useState<'APPROVED' | 'REJECTED' | null>(null)
    const [submittingReview, setSubmittingReview] = useState(false)
    const [diffField, setDiffField] = useState<'title' | 'description' | null>(null)
    const [isEditedPersistent, setIsEditedPersistent] = useState(initialTask.isEdited)
    const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
    // Finishing a record's renewal task: whether its new document came (§7.62).
    const [finishingRenewal, setFinishingRenewal] = useState(false)
    const [itemToDelete, setItemToDelete] = useState<{ type: 'ATTACHMENT' | 'COST' | 'COST_ADDITION' | 'SUBMISSION_NOTE', itemId: string } | null>(null)
    const [locationToDelete, setLocationToDelete] = useState<{ index?: number, date?: string } | null>(null)
    const action = useBusyAction()

    const router = useRouter()
    const { showToast } = useToast()

    // Re-seed local state when the server sends a fresh task (after
    // router.refresh), in the same render rather than one render late.
    // Drawn again by someone else's change while this person edits or reviews
    // it, what they're doing stays as they left it (DESIGN.md §8).
    useAdjustOnChange([initialTask], () => {
        setTask(initialTask)
        setExistingAttachments(attachmentsOf(initialTask))
        if (!isEditing) setEditForm(editFormFrom(initialTask))
    })

    // What the most recent edit changed, for the "edited" badges and the diff
    // viewer. task.comments arrives already parsed (F-12: Json, not a
    // JSON-in-string column) — no JSON.parse needed anymore.
    const latestChanges: { title?: any, description?: any } | null = useMemo(() => {
        if (!Array.isArray(task.comments)) return null
        const lastEdit = [...task.comments].reverse().find((l: any) => l.type === 'TASK_EDITED')
        return lastEdit?.changes ?? null
    }, [task.comments])

    // Past the date that counts, its extension once there is one, and not yet
    // done. Moved on at it, so a page left open across it locks then
    // (lib/useDeadlineClock.ts; §7.34, 34a-2).
    const deadlineAt = countingDeadline(task).getTime()
    const clock = useDeadlineClock(deadlineAt, now)
    const isOverdue = deadlineAt < clock && ['PENDING', 'IN_PROGRESS'].includes(task.status)
    // Extending its deadline, once passed, for whoever holds it over this one (§7.34, 34a-2).
    const ownHandInRecorded = countsAsHandIn(latestHandIns(task.assigneeHandIns).get(userId))
    const returnLabel = t(task.status === 'IN_PROGRESS' ? 'work_resubmission_action' : 'return_to_in_progress')
    const mayReturnToProgress = mayReopen(can, 'tasks.revert', task) && !nested?.finished && reopenDeadlineMode(task, clock) !== 'blocked' && !hasPaidTaskCosts(task)
    const mayExtendThis = can('tasks.extend')
        && (scope('tasks.extend') !== 'TEAM' || !!task.assignees?.some((a: any) => a.id === userId || a.teamLeaderId === userId))
        && mayExtend(task, new Date(clock))
    const [extending, setExtending] = useState(false)
    // Asking for more time once passed, its person holding the permission, while none of theirs waits (§7.34, 34b-2).
    const mayAskTime = can('tasks.ask_time') && !!isOnTask && !moreTimeAsked && mayExtend(task, new Date(clock))
    const [askingTime, setAskingTime] = useState(false)
    // Past it, whoever does it adds nothing more to it and takes nothing off
    // it, and is told to see whoever assigned it. Each block is told so, rather
    // than a click anywhere on the page caught by the words on what was clicked.
    const isUserAssignee = task.assignees?.some((a: any) => a.id === userId)
    const isRestrictedRole = !seesOthersTasks || (teamReach && isUserAssignee)
    const locked = isRestrictedRole && isOverdue

    // Who it can be moved to, asked for when Transfer opens: undefined while
    // they load, null if they couldn't be. The names-only list for
    // transferring, in the task's company, already who the server accepts:
    // held for a team, the team (PR 371).
    const [transferPeople, setTransferPeople] = useState<Assignable[] | null | undefined>(undefined)
    const [peopleTries, setPeopleTries] = useState(0)
    const [retryingPeople, setRetryingPeople] = useState(false)
    useEffect(() => {
        if (!isTransferModalOpen) return
        fetchRetrying(assigneesUrl('tasks.transfer', task.companyId))
            .then(r => {
                if (!r.ok) throw new Error(`Couldn't load the people (${r.status})`)
                return r.json()
            })
            .then(result => {
                const offered: Assignable[] = Array.isArray(result?.data) ? result.data : []
                // Whoever's on it now, at work or not, can be taken off it: only
                // the people added must be at work (task transfer in place).
                const onIt: Assignable[] = (task.assignees || []).filter((a: Assignable) => !offered.some(person => person.id === a.id))
                setTransferPeople([...offered, ...onIt])
            })
            .catch(() => setTransferPeople(null))
            .finally(() => setRetryingPeople(false))
    }, [isTransferModalOpen, peopleTries, task.companyId, task.assignees])
    const openTransfer = () => {
        setTransferAssigneeIds(task.assignees?.map((a: any) => a.id) || [])
        setIsTransferModalOpen(true)
    }

    // Whoever it's for has seen how it changed: recorded, so the notice
    // stays gone. Not recorded, it stays, and says why.
    const handleDismiss = async () => {
        try {
            const res = await fetch(`/api/tasks/${task.id}/acknowledge`, { method: 'PUT' })
            if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                showToast(data.error || t('error_generic'), 'error')
                return
            }
            setIsEditedPersistent(false)
            setTask({ ...task, isEdited: false })
            router.refresh()
        } catch (e) {
            console.error(e)
            showToast(t('error_generic'), 'error')
        }
    }

    const handleUpload = useCallback(async (isDraft: boolean, isEmergency?: boolean, renewal?: RenewalChoiceSent): Promise<boolean> => {
        if (uploading) return false
        setUploading(true)
        setLoadingType(isDraft ? 'DRAFT' : 'SUBMIT')
        console.log('handleUpload started, isDraft:', isDraft)

        try {
            // Each cost's receipt, as a file of its own, first: one not
            // uploaded stops the save, rather than the cost saved without it.
            const costs: any[] = []
            for (const { receipt, ...entry } of costEntries) {
                let receiptUrl: string | null = receipt ? uploadedReceipts.current.get(receipt) ?? null : null
                if (receipt && !receiptUrl) {
                    const formData = new FormData()
                    formData.append('file', await fileToSend(receipt, t, locale))
                    formData.append('folder', RECEIPTS_FOLDER)
                    const res = await fetch('/api/upload', { method: 'POST', headers: isEmergency ? { 'X-Emergency-Save': 'true' } : undefined, body: formData }).catch(() => null)
                    const result = res?.ok ? await res.json().catch(() => null) : null
                    if (!result?.success || typeof result.data?.url !== 'string') throw new Error(t('cost_receipt_upload_failed'))
                    receiptUrl = result.data.url as string
                    uploadedReceipts.current.set(receipt, receiptUrl)
                }
                costs.push({ ...entry, receiptUrl })
            }

            // Each under its own name: the stored one is made up.
            const uploadedFilesSent: { url: string; name: string }[] = []
            // Taken off it, only costs go: a note, files or a check-in kept
            // from before the move aren't theirs to add now (task transfer in place).
            if (pendingFiles.length > 0 && !isFormer) {
                for (const file of pendingFiles) {
                    const cached = uploadedFiles.current.get(file)
                    // An emergency save leaves behind one that can't go, rather than stop for it.
                    const sent = await (isEmergency ? smallerFile(file) : fileToSend(file, t, locale))
                    if (cached) {
                        uploadedFilesSent.push({ url: cached, name: sent.name })
                        continue
                    }
                    const formData = new FormData()
                    formData.append('file', sent)
                    formData.append('taskId', task.id)

                    try {
                        const uploadRes = await fetch('/api/upload', {
                            method: 'POST',
                            // Emergency saves need this on the upload step too,
                            // not just the final submit PUT below — the server
                            // now exempts POST /api/upload the same way when
                            // this header is present (see lib/api-utils.ts),
                            // otherwise a suspended/banned user's attachment
                            // never makes it in even though their note does.
                            headers: isEmergency ? { 'X-Emergency-Save': 'true' } : undefined,
                            body: formData
                        })

                        if (uploadRes.ok) {
                            const result = await uploadRes.json()
                            const data = result.data
                            if (result.success && data.url) {
                                uploadedFiles.current.set(file, data.url)
                                uploadedFilesSent.push({ url: data.url, name: sent.name })
                            }
                        } else {
                            console.error(`Upload failed for ${file.name}`)
                        }
                    } catch (err) {
                        console.error(`Upload error for ${file.name}:`, err)
                    }
                }

                if (!isEmergency && uploadedFilesSent.length !== pendingFiles.length) {
                    showToast(t('failed_upload_files'), 'error')
                    return false
                }
            }

            const headers: any = { 'Content-Type': 'application/json' }
            if (isEmergency) {
                headers['X-Emergency-Save'] = 'true'
            }

            const res = await fetch(`/api/tasks/${task.id}/submit`, {
                method: 'PUT',
                body: JSON.stringify(isFormer ? { newAttachments: [], costs, isDraft: true } : {
                    newAttachments: uploadedFilesSent,
                    note,
                    costs,
                    location,
                    ...(location && appSigns.current ? { appSigns: appSigns.current } : {}),
                    isDraft,
                    ...(renewal ? { renewal } : {}),
                }),
                headers
            })

            if (!res.ok) {
                if (res.status === 401) {
                    showToast(SESSION_EXPIRED_MESSAGE, 'error')
                    redirectAfterSessionExpiry(router)
                    return false
                }
                const data = await res.json().catch(() => ({}))
                throw new Error(data.error || 'Submission failed')
            }

            // Clear form fields even for drafts to avoid duplication on next save
            setNote('')
            setCost('')
            setCostName({ text: '', entryId: null })
            setLocation('')
            setLocationStatus('')
            setPendingFiles([])
            setCostEntries([])
            setCostReceipt(null)
            uploadedReceipts.current.clear()
            uploadedFiles.current.clear()

            const result = await res.json()
            showToast(t(isFormer ? 'former_part_costs_saved' : isDraft ? 'draft_saved_success'
                : result.data?.status === 'IN_PROGRESS' ? 'work_hand_in_recorded' : 'task_submitted_success'), 'success')
            router.refresh()
            return true
        } catch (error: any) {
            console.error('handleUpload error:', error)
            showToast(error.message || t('failed_save_generic') as any, 'error')
            return false
        } finally {
            setUploading(false)
            setLoadingType(null)
        }
    }, [uploading, pendingFiles, task.id, note, costEntries, location, showToast, t, locale, router, isFormer])


    const handleFiles = (newFiles: File[]) => {
        const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx']

        const validFiles = newFiles.filter(file => {
            // 1. Check Size
            if (file.size > pickMaxBytes(file)) {
                showToast(t('records_file_too_large').replace('{name}', shownFileName(file.name)).replace('{max}', pickMaxText(file, locale)), 'error')
                return false
            }

            // 2. Check Extension
            const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase()
            if (!allowedExtensions.includes(ext)) {
                showToast(`${t('error_generic') || 'Invalid file type'}: ${shownFileName(file.name)}`, 'error')
                return false
            }

            return true
        })
        setPendingFiles(prev => [...prev, ...validFiles])
        return validFiles
    }

    const removePendingFile = (index: number) => {
        setPendingFiles(prev => prev.filter((_, i) => i !== index))
    }

    const handleAddCost = (name: PickedName = costName) => {
        if (!cost) return
        if (parseFloat(cost) < 0) {
            showToast(t('cost_negative_error'), 'error')
            return
        }
        setCostEntries(prev => [...prev, { amount: parseFloat(cost), description: name.text, nameEntryId: name.entryId, receipt: costReceipt }])
        setCost('')
        setCostName({ text: '', entryId: null })
        setCostReceipt(null)
    }

    // A photo or PDF the upload route takes.
    const handleCostReceipt = (files: File[]) => {
        const file = files[0]
        if (!file) return []
        if (file.size > pickMaxBytes(file)) {
            showToast(t('cost_receipt_too_large').replace('{max}', pickMaxText(file, locale)), 'error')
            return []
        }
        const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase()
        if (!RECEIPT_ACCEPT.split(',').includes(ext)) {
            showToast(t('cost_receipt_wrong_type'), 'error')
            return []
        }
        setCostReceipt(file)
        return [file]
    }

    const removeCostEntry = (index: number) => {
        setCostEntries(prev => prev.filter((_, i) => i !== index))
    }

    // A record's renewal task, handed in by its one assignee who can renew
    // the record: they say whether the new document came (§7.62). Anyone
    // else hands it in as any task, and the record waits for its document.
    const asksRenewal = !!task.recordId && !!initialTask.renews && !task.renewalSettledAt && userRole !== 'SUPER_ADMIN'
        && can('records.contribute') && requiredAssigneeIds(task.assignees ?? []).length === 1

    const handleUploadRequest = () => {
        if (asksRenewal) {
            setFinishingRenewal(true)
        } else if (pendingFiles.length === 0 && costEntries.length === 0 && !note.trim()) {
            setShowSubmitConfirm(true)
        } else {
            handleUpload(false)
        }
    }

    useEffect(() => listenForEmergencySave(async () => {
        const isUserAssignee = task.assignees?.some((a: any) => a.id === userId)
        // Taken off it, only the costs they added to their part are saved, while it takes them.
        if (isFormer) {
            if (costEntries.length > 0 && partTakesCosts(task.formerParts, userId) && !DECIDED.includes(task.status)) await handleUpload(true, true)
            return
        }
        if ((!seesOthersTasks || isUserAssignee) && !['PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(task.status)) {
            await handleUpload(true, true)
        }
    }), [task.status, userId, task.assignees, handleUpload, seesOthersTasks, isFormer, costEntries.length, task.formerParts])

    const handleCaptureLocation = async () => {
        if (['PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(task.status)) {
            showToast(t('cannot_edit_submitted_task'), 'error')
            return
        }

        if (!navigator.geolocation) {
            setLocationStatus('Geolocation not supported')
            return
        }

        try {
            const comments = (Array.isArray(task.comments) ? task.comments : [])
            const userLocationCount = Array.isArray(comments) ? comments.filter((c: any) => c.type === 'LOCATION_ADDED' && c.authorId === userId).length : 0
            if (userLocationCount >= 10) {
                showToast(t('max_locations_error'), 'error')
                return
            }
        } catch (e) { console.error(e) }

        setCapturingLocation(true)
        setLocationStatus(t('capturing_location_button'))

        // Best-of-window rather than first-fix. Accuracy improves as the
        // receiver locks: getCurrentPosition took one shot, and with a ten
        // second timeout the satellite fix had usually not arrived, so the
        // browser handed back the coarse network position instead. The setting
        // that asked for precision and the setting that denied it time to
        // arrive were on the same line.
        //
        // watchPosition keeps the smallest accuracy seen, stops early once the
        // reading is good enough to be worth stopping for, and gives up at
        // WINDOW_MS with whatever it has — which is still better than the
        // single shot it replaces.
        const WINDOW_MS = 20000
        const GOOD_ENOUGH_METERS = 25

        let best: GeolocationPosition | null = null
        let settled = false
        let watchId: number | null = null
        let timer: ReturnType<typeof setTimeout> | null = null
        // Inside the app, what the phone says of it (LATER_CHANGES_PLAN.md §7.83); null in a browser.
        const phone = taskLocationSigns(task.id)

        const stop = () => {
            if (watchId !== null) navigator.geolocation.clearWatch(watchId)
            if (timer !== null) clearTimeout(timer)
        }

        const finish = async () => {
            if (settled) return
            settled = true
            stop()
            if (!best) {
                setLocationStatus(t('location_failed_unavailable' as any))
                setCapturingLocation(false)
                return
            }
            await saveLocation(best, phone)
        }

        watchId = navigator.geolocation.watchPosition(
            (pos) => {
                phone?.begin()
                if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos
                if (pos.coords.accuracy <= GOOD_ENOUGH_METERS) void finish()
            },
            (err) => {
                // Every failure used to render as "Failed to get location".
                // Someone who blocked the permission needs entirely different
                // advice from someone standing indoors waiting for a lock, and
                // err.code is what distinguishes them.
                if (err.code === err.PERMISSION_DENIED) {
                    settled = true
                    stop()
                    setLocationStatus(t('location_failed_denied' as any))
                    setCapturingLocation(false)
                    return
                }
                // POSITION_UNAVAILABLE and TIMEOUT are not final while the
                // window is open: a later reading may still arrive.
                if (!best && err.code === err.POSITION_UNAVAILABLE) {
                    setLocationStatus(t('location_searching' as any))
                }
            },
            { enableHighAccuracy: true, timeout: WINDOW_MS, maximumAge: 0 },
        )

        timer = setTimeout(() => { void finish() }, WINDOW_MS)
    }

    const saveLocation = async (pos: GeolocationPosition, phone: ReturnType<typeof taskLocationSigns>) => {

        const { latitude, longitude, accuracy } = pos.coords
        // Alongside the address below, so the two don't add up.
        const said = phone?.signs({ latitude, longitude, accuracy })
        let locationName = ''

        // Reverse Geocoding via HERE API
        const apiKey = process.env.NEXT_PUBLIC_HERE_API_KEY
        if (apiKey) {
            try {
                const res = await fetch(`https://revgeocode.search.hereapi.com/v1/revgeocode?at=${latitude},${longitude}&apiKey=${apiKey}&lang=${locale === 'ar' ? 'ar' : 'en'}`)
                if (res.ok) {
                    const result = await res.json()
                    const data = result.data
                    if (data.items && data.items.length > 0) {
                        locationName = data.items[0].address.label
                    }
                }
            } catch (e) { console.error('Reverse geocode failed', e) }
        }

        // accuracy travels with the position and is kept permanently: it is
        // what lets a verdict be re-examined later rather than re-argued, and
        // what lets verification decline to guess at all.
        const locationString = JSON.stringify({ latitude, longitude, accuracy, address: locationName })
        setLocation(locationString)
        setLocationStatus(t('location_captured_saving'))
        appSigns.current = await said ?? null

        try {
            const res = await fetch(`/api/tasks/${task.id}/submit`, {
                method: 'PUT',
                body: JSON.stringify({
                    note: '',
                    costEntries: [],
                    location: locationString,
                    locationName: locationName,
                    isDraft: true,
                    ...(appSigns.current ? { appSigns: appSigns.current } : {}),
                }),
                headers: { 'Content-Type': 'application/json' }
            })

            if (res.ok) {
                setLocationStatus(t('location_saved_success'))
                setLocation('')
                router.refresh()
                setTimeout(() => setLocationStatus(''), 3000)
            } else {
                throw new Error('Auto-save failed')
            }
        } catch (error) {
            console.error('Location save failed:', error)
            setLocationStatus(t('failed_save_generic'))
        }
        setCapturingLocation(false)
    }

    const handleApprove = () => {
        setReviewAction('APPROVED')
        setIsReviewModalOpen(true)
    }

    const handleReject = () => {
        setReviewAction('REJECTED')
        setIsReviewModalOpen(true)
    }

    // Approved, it's rated once done: no points are given here (LATER_CHANGES_PLAN.md §7.6).
    const submitReview = async (forcedStatus?: string) => {
        if (submittingReview) return
        setSubmittingReview(true)

        const action = forcedStatus || reviewAction

        try {
            const res = await fetch(`/api/tasks/${task.id}/review`, {
                method: 'POST',
                body: JSON.stringify({ action }),
                headers: { 'Content-Type': 'application/json' }
            })

            if (!res.ok) throw new Error('Review failed')

            showToast(action === 'APPROVED' ? t('task_approved_success') : t('task_rejected_success'), 'success')
            setIsReviewModalOpen(false)
            router.refresh()
        } catch (e) {
            console.error(e)
            showToast(t('failed_process_review'), 'error')
        } finally {
            setSubmittingReview(false)
        }
    }

    const handleDelete = async () => {
        try {
            const res = await fetch(`/api/tasks/${task.id}/delete`, { method: 'DELETE' })
            if (!res.ok) {
                // Said as the server says it, such as a task whose costs were paid meanwhile.
                const body = await res.json().catch(() => null)
                showToast(body?.error || t('error_generic'), 'error')
                setShowDeleteConfirm(false)
                if (res.status === 409) router.refresh()
                return
            }
            showToast(t('task_deleted_success'), 'success')
            router.push(nested?.originalHref ?? returnPlace('/dashboard/tasks'))
            router.refresh()
        } catch (e) {
            console.error(e)
            showToast(t('error_generic'), 'error')
            setShowDeleteConfirm(false)
        }
    }

    const handleTransfer = async ({ heldGoesTo, reason, extendDays }: TransferChoices) => {
        if (transferAssigneeIds.length === 0 || transferring) return
        setTransferring(true)
        try {
            const res = await fetch(`/api/tasks/${task.id}/transfer`, {
                method: 'POST',
                // With who takes the cash advance money someone taken off holds (CLIENTS_PLAN.md §7.9, 7h),
                // the reason, and the days past its date (task transfer in place).
                body: JSON.stringify({ newAssigneeIds: transferAssigneeIds, ...(heldGoesTo ? { heldGoesTo } : {}), ...(reason ? { reason } : {}), ...(extendDays !== null ? { extendDays } : {}) }),
                headers: { 'Content-Type': 'application/json' }
            })
            if (!res.ok) {
                if (res.status === 401) {
                    showToast(SESSION_EXPIRED_MESSAGE, 'error')
                    redirectAfterSessionExpiry(router)
                    return
                }
                const data = await res.json().catch(() => ({}))
                // Passing money on asks for the code: turned down, its prompt said what it needed.
                if (data.code === 'STEP_UP_REQUIRED' || data.code === 'MFA_ENROL_REQUIRED') return
                const refusal = TRANSFER_REFUSALS[data.code as string]
                throw new Error(refusal ? t(refusal) : data.error || 'Transfer failed')
            }
            showToast(t('task_transfer_success'), 'success')
            setIsTransferModalOpen(false)
            // Someone who handed their own task on is off it now: back to the list,
            // the task no longer theirs to open here (task transfer in place).
            if (isOnTask && !transferAssigneeIds.includes(userId)) router.push(returnPlace('/dashboard/tasks'))
            else router.refresh()
        } catch (e: any) {
            console.error(e)
            showToast(e.message || t('failed_transfer_task'), 'error')
        } finally {
            setTransferring(false)
        }
    }

    const handleEditClick = () => {
        if (['APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(task.status)) {
            showToast(t('cannot_edit_submitted_task'), 'error')
            return
        }
        setEditForm(editFormFrom(task))
        setIsEditing(true)
    }

    const handleSaveDetails = async (e: React.FormEvent) => {
        e.preventDefault()
        let hasError = false
        const errors = { title: '', description: '', locationId: '' }

        if (!editForm.title.trim()) {
            errors.title = t('title_required')
            hasError = true
        }
        if (!editForm.description.trim()) {
            errors.description = t('description_required')
            hasError = true
        }

        // A new client leaves the task without its old client's location:
        // another is picked (CLIENTS_PLAN.md §2.3). A task from before
        // locations keeps its text until one is.
        const clientChanged = editForm.clientId !== (task.clientId ?? '')
        if (clientChanged && !editForm.locationId && task.locationId) {
            errors.locationId = t('task_location_required')
            hasError = true
        }

        if (hasError) {
            setEditFieldErrors(errors)
            return
        }

        try {
            const { clientId, locationId, titleEntryId, ...details } = editForm
            // The name its title is picked as, sent when the title or it changes.
            const titleChanged = editForm.title !== task.title || titleEntryId !== (task.titleEntryId ?? null)
            const res = await fetch(`/api/tasks/${task.id}/details`, {
                method: 'PUT',
                body: JSON.stringify({
                    ...details,
                    // Who it's assigned to now, drawn again if it was moved
                    // while the dialog was open: each is told of the edit.
                    assigneeIds: task.assignees?.map((a: any) => a.id) ?? [],
                    ...(titleChanged ? { titleEntryId } : {}),
                    ...(clientChanged ? { clientId: clientId || null } : {}),
                    ...(locationId && locationId !== task.locationId ? { locationId } : {}),
                }),
                headers: { 'Content-Type': 'application/json' }
            })
            if (!res.ok) {
                if (res.status === 401) {
                    showToast(SESSION_EXPIRED_MESSAGE, 'error')
                    redirectAfterSessionExpiry(router)
                    return
                }
                const data = await res.json().catch(() => ({}))
                throw new Error(data.error || 'Update failed')
            }
            showToast(t('task_details_updated_success'), 'success')
            setIsEditing(false)
            router.refresh()
        } catch (e: any) {
            console.error(e)
            showToast(e.message || t('failed_update_task'), 'error')
        }
    }

    const handleDeleteItem = (type: 'ATTACHMENT' | 'COST' | 'COST_ADDITION' | 'SUBMISSION_NOTE', itemId: string) => {
        setItemToDelete({ type, itemId })
    }

    const confirmDeleteItem = async () => {
        if (!itemToDelete) return
        const { type, itemId } = itemToDelete
        try {
            const res = await fetch(`/api/tasks/${task.id}/items`, {
                method: 'DELETE',
                body: JSON.stringify({ type, itemId }),
                headers: { 'Content-Type': 'application/json' }
            })

            if (!res.ok) {
                // Why, when the server says: a cost already paid stays.
                const body = await res.json().catch(() => null)
                showToast(body?.error || t('error_generic'), 'error')
                // Refused for good: pressing Delete again can't change it, so
                // the window closes and the page shows the task as it is now.
                if (res.status === 409) { setItemToDelete(null); router.refresh() }
                return
            }
            showToast(t('item_deleted_success') || 'Deleted successfully', 'success')
            setItemToDelete(null)
            router.refresh()
        } catch (e) {
            console.error(e)
            showToast(t('error_generic'), 'error')
        }
    }

    const confirmDeleteLocation = async () => {
        if (!locationToDelete) return
        try {
            const res = await fetch(`/api/tasks/${task.id}/locations`, {
                method: 'DELETE',
                body: JSON.stringify(locationToDelete),
                headers: { 'Content-Type': 'application/json' }
            })
            if (!res.ok) throw new Error('Delete location failed')
            showToast(t('location_deleted_success'), 'success')
            setLocationToDelete(null)
            router.refresh()
        } catch (e) {
            console.error(e)
            showToast(t('failed_delete_location'), 'error')
        }
    }

    // As the lists show it, completed without the rating its company asks for.
    const status = shownStatus(task, initialTask.company?.taskRatingOptional)
    const decidedBy = DECIDED.includes(task.status) && task.lastStatusUpdateBy
        ? t('list_status_by').replace('{name}', decidedByName(task.lastStatusUpdateBy, locale))
        : undefined
    // Its costs, once it's done, are paid or waiting to be.
    const owesCosts = task.totalCost !== undefined && task.totalCost > 0 && isApproved(task.status)
    const deleted = (task.assignees ?? []).filter((a: any) => a.status === 'DELETED')
    // Each in the page's language, or the one they have (PR 413).
    const names = (task.assignees ?? []).map((a: any) => personName(a, locale))
    const creatorName = creator && personName(creator, locale)
    const reviewing = !isRestricted && mayManage('tasks.review') && task.status === 'PENDING_CONFIRMATION'
    const editable = !isRestricted && ['PENDING', 'IN_PROGRESS'].includes(task.status) && mayManage('tasks.edit')
    const transferable = !isRestricted && !nested?.finished && canTransfer && ['IN_PROGRESS', 'PENDING'].includes(task.status)
    // What the last edit changed, for whoever it's for to see.
    const seesChanges = (task.isEdited || isEditedPersistent) && isOnTask
    const place = (task.place || task.location) ? placeOf(task) : null

    const showReturnInHeader = ['PENDING_CONFIRMATION', 'IN_PROGRESS'].includes(task.status) && mayReturnToProgress && !hasReimbursements
    const menu: MenuItem[] = [
        ...(transferable ? [{ key: 'transfer', icon: UserSwitchIcon, label: t('transfer_to_another_employee'), onSelect: openTransfer }] : []),
        ...(mayReturnToProgress && !hasReimbursements && !showReturnInHeader
            ? [{ key: 'revert', icon: ArrowCounterClockwiseIcon, label: returnLabel, onSelect: () => setShowRevertConfirm(true) }]
            : []),
        // A task whose costs are paid, in full or in part, stays (CLIENTS_PLAN.md §4.2).
        ...(!isRestricted && !nested?.finished && !nested?.original && mayManage('tasks.delete') && !hasPaidCosts
            ? [{ key: 'delete', icon: TrashIcon, label: t('delete_task_button'), danger: true, onSelect: () => setShowDeleteConfirm(true) }]
            : []),
    ]

    const reviewActions = reviewing || showReturnInHeader ? (
        <>
            {/* Edit task stays beside Request resubmission while a round is open (§7.52). */}
            {editable && <Button icon={PencilSimpleIcon} onClick={handleEditClick}>{t('edit_task_button')}</Button>}
            {showReturnInHeader && <Button icon={ArrowCounterClockwiseIcon} onClick={() => setShowRevertConfirm(true)}>{returnLabel}</Button>}
            {reviewing && <>
                <Button icon={XIcon} onClick={handleReject}>{t('reject_button')}</Button>
                <Button variant="primary" icon={CheckIcon} onClick={handleApprove}>{t('approve_button')}</Button>
            </>}
        </>
    ) : editable && <Button icon={PencilSimpleIcon} onClick={handleEditClick}>{t('edit_task_button')}</Button>
    const paymentBadge = owesCosts && (
        <StatusBadge tone={task.paymentStatus === 'PAID' ? 'good' : 'waiting'}>{t(task.paymentStatus === 'PAID' ? 'task_payment_paid' : 'task_payment_pending')}</StatusBadge>
    )
    const content = (
        <>
            {nested ? (
                <>
                    {decidedBy && <p className="ui-hint">{decidedBy}</p>}
                    {paymentBadge && <div>{paymentBadge}</div>}
                    {reviewActions && <div className="ui-page-actions">{reviewActions}</div>}
                </>
            ) : (
                <PageHeader
                    title={(
                        <span className="ui-title-with-badge">
                            <bdi>{task.title}</bdi>
                            <StatusBadge tone={taskStatusTone(status)}>{t(`status_${status.toLowerCase()}` as TranslationKey)}</StatusBadge>
                            {owesCosts && (
                                <StatusBadge tone={task.paymentStatus === 'PAID' ? 'good' : 'waiting'}>{task.paymentStatus === 'PAID' ? t('task_payment_paid') : t('task_payment_pending')}</StatusBadge>
                            )}
                        </span>
                    )}
                    subtitle={decidedBy}
                    back={{ href: '/dashboard/tasks', label: modules.label('tasks') }}
                    action={reviewActions}
                />
            )}

            <WorkHandInProgress people={task.assignees} saved={task.assigneeHandIns} status={task.status} />

            {/* Taken off it in a transfer: where their part stands, and handing it in (task transfer in place). */}
            {isFormer && (
                <SectionBoundary name="FormerPartCard">
                    <FormerPartCard task={task} userId={userId} saveCosts={() => handleUpload(true)} unsavedCosts={costEntries.length > 0} />
                </SectionBoundary>
            )}

            {/* Its rating, at the top while it's awaited, and the ratings once given (LATER_CHANGES_PLAN.md §7.6). */}
            {/* Wrapped so a rating notice can open the page on it (lib/notice-target.ts, ratingCard). */}
            <div id={`${RATING_ANCHOR}${task.id}`} className="ui-rating-anchor">
                <WorkRating kind="TASK" workId={task.id} people={[...(task.assignees ?? []), ...(task.formerAssignees ?? [])]} page={rating} handedIn={{ at: task.handedInAt ?? null, deadline: task.deadline }} />
            </div>

            {/* Someone it's for was deleted: whoever transfers tasks moves it on. */}
            {deleted.length > 0 && canTransfer && !DECIDED.includes(task.status) && (
                <Card title={t('assignee_deleted_alert')}>
                    <p>{t('task_assignee_deleted_msg').replace('{name}', deleted.map((a: any) => personName(a, locale)).join(locale === 'ar' ? '، ' : ', '))}</p>
                    {transferable && (
                        <div className="ui-form-actions">
                            <Button variant="primary" icon={UserSwitchIcon} onClick={openTransfer}>{t('transfer_to_another_employee')}</Button>
                        </div>
                    )}
                </Card>
            )}

            {/* Changed since it was given: whoever it's for sees what changed, and says they've seen it. */}
            {task.isEdited && (!seesOthersTasks || isOnTask) && (
                <Card title={t('task_updated_alert')}>
                    <LastEditLine task={task} authorsAr={authorsAr} />
                    <div className="ui-form-actions">
                        <Button variant="primary" onClick={() => action.run('dismiss', handleDismiss)} disabled={action.running} busy={action.is('dismiss')}>{t('i_understand_button')}</Button>
                        {/* They stay until the change is seen, so it can be opened again and closing it
                            gives the focus back to its button (DESIGN.md §5.5, "What an edit changed"). */}
                        {seesChanges && latestChanges?.title && (
                            <Button onClick={() => setDiffField('title')}>{t('task_see_title_changes')}</Button>
                        )}
                        {seesChanges && latestChanges?.description && (
                            <Button onClick={() => setDiffField('description')}>{t('task_see_description_changes')}</Button>
                        )}
                    </div>
                </Card>
            )}

            <Card
                title={t('task_details')}
                actions={(mayExtendThis || mayAskTime || menu.length > 0) && (
                    // Together at the end, beside each other, not spread across the head.
                    <div className="ui-card-actions">
                        {mayExtendThis && <Button size="sm" variant="quiet" icon={CalendarPlusIcon} onClick={() => setExtending(true)}>{t('obligation_extend_button')}</Button>}
                        {mayAskTime && <Button size="sm" variant="quiet" icon={HourglassMediumIcon} onClick={() => setAskingTime(true)}>{t('more_time_ask_button')}</Button>}
                        {menu.length > 0 && <RowMenu label={t('ui_more_actions_for').replace('{name}', task.title)} tooltip={t('ui_more_actions')} items={menu} />}
                    </div>
                )}
            >
                {task.description && <p className="ui-prose" dir="auto">{task.description}</p>}
                {moreTimeAsked && <p className="ui-hint ui-hint-waiting" role="status">{t('more_time_waiting')}</p>}
                <Details items={[
                    ...(place ? [{
                        label: t('task_location'),
                        value: place.link
                            ? <a href={place.link} target="_blank" rel="noopener noreferrer"><bdi>{place.name || place.link}</bdi><span className="ui-visually-hidden"> {t('ui_opens_new_tab')}</span></a>
                            : <bdi>{place.name}</bdi>,
                    }] : []),
                    // A client's location is named with its client already.
                    ...(task.client?.name && !place?.ofClient ? [{ label: t('client_label'), value: <bdi>{clientName(task.client, locale)}</bdi> }] : []),
                    { label: t('assigned_by'), value: creatorName ? <bdi>{creatorName}</bdi> : t('role_super_admin') },
                    // Only the date that counts is held on one line, with its overdue mark; the line may wrap between the two.
                    { label: t('deadline_label'), value: task.extendedTo ? <>
                        <SafeDate date={task.deadline} locale={locale} />
                        {locale === 'ar' ? ' ' : ', '}{t('obligation_deadline_extended_to').split('{date}')[0]}<DueDate overdue={isOverdue}><SafeDate date={task.extendedTo} locale={locale} /></DueDate>{t('obligation_deadline_extended_to').split('{date}')[1]}
                    </> : <DueDate overdue={isOverdue}><SafeDate date={task.deadline} locale={locale} /></DueDate> },
                    // When it was handed in, while it's handed in or decided; late, after its deadline as set (§7.34, 34a-3).
                    ...(task.handedInAt && HANDED_OR_DECIDED.includes(task.status) ? [{ label: t('handed_in_label'), value: <><SafeDate date={task.handedInAt} locale={locale} showTime />{handedInLate(task) && <>{locale === 'ar' ? '، ' : ', '}<span className="ui-hint-waiting">{t('handed_in_late')}</span></>}</> }] : []),
                    // Its points as they were typed, for work approved before ratings came in; rated work's are its ratings (§7.6).
                    ...(holdsTypedPoints(task.status, !!task.ratingDue) ? [{ label: t('points_label_plural'), value: countOf(t, locale, task.difficulty ?? 0, 'pts') }] : []),
                    { label: t('assignees_label'), value: names.length ? <bdi>{new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' }).format(names)}</bdi> : t('no_assignee') },
                ]} />
            </Card>

            <SectionBoundary name="TaskCommentsLog">
                <TaskCommentsLog
                    task={task}
                    authorsAr={authorsAr}
                    userId={userId}
                    locked={locked}
                    onDeleteNote={(date: string) => handleDeleteItem('SUBMISSION_NOTE', date)}
                />
            </SectionBoundary>

            <Card title={t('attachments_label')}>
                {existingAttachments.length > 0
                    ? (
                        <FileChips label={t('attachments_label')}>
                            {existingAttachments.map((att: any, i) => (
                                <FileChip
                                    key={att.url}
                                    name={nameOr(att.name, t('file_unnamed'), i + 1, locale)}
                                    href={att.url}
                                    by={att.uploadedBy}
                                    on={att.uploadedAt}
                                    onRemove={task.status === 'IN_PROGRESS' && !locked && (att.uploadedById === userId || can('tasks.edit')) ? () => handleDeleteItem('ATTACHMENT', att.url) : undefined}
                                />
                            ))}
                        </FileChips>
                    )
                    : <p className="ui-hint">{t('no_attachments_msg')}</p>}
            </Card>

            <Card title={t('task_reference_title')}>
                <Details items={[
                    { label: t('task_reference_fees'), value: taskReferenceMoney(task.fees ?? 0, locale) },
                    { label: t('task_reference_expected'), value: taskReferenceMoney(task.expectedCost ?? 0, locale) },
                ]} />
            </Card>

            <TaskCostsSection
                task={task}
                userId={userId}
                locked={locked}
                onDeleteItem={handleDeleteItem}
                getMemberCosts={getMemberCosts}
                getMemberPaymentStatus={getMemberPaymentStatus}
            />

            {/* The costs someone taken off it adds to their part, while it's open or sent back to them. */}
            {isFormer && partTakesCosts(task.formerParts, userId) && !DECIDED.includes(task.status) && (
                <TaskSubmissionForm
                    costsOnly
                    pendingFiles={[]}
                    onAddFiles={() => {}}
                    onRemoveFile={() => {}}
                    uploading={uploading}
                    costName={costName}
                    setCostName={setCostName}
                    companyId={task.companyId}
                    taskId={task.id}
                    clientId={task.clientId ?? null}
                    cost={cost}
                    setCost={setCost}
                    onAddCost={handleAddCost}
                    listOnly={costNamesFromList}
                    costReceipt={costReceipt}
                    onCostReceipt={handleCostReceipt}
                    onClearCostReceipt={() => setCostReceipt(null)}
                    costEntries={costEntries}
                    onRemoveCostEntry={removeCostEntry}
                    note=""
                    setNote={() => {}}
                    capturingLocation={false}
                    locationStatus=""
                    onCaptureLocation={() => {}}
                    onSaveDraft={() => handleUpload(true)}
                    onSubmitRequest={() => {}}
                    loadingType={loadingType}
                    locked={locked}
                />
            )}

            {/* Everyone taken off it, and their parts, for whoever reviews them (task transfer in place).
                Reaching it only as a removed person's leader, those they lead and no one else. */}
            <SectionBoundary name="FormerPeopleCard">
                <FormerPeopleCard task={task} userId={userId} onlyLedBy={isRestricted ? userId : undefined} />
            </SectionBoundary>

            {!isRestricted && (
                <>
                    <TaskLocationHistorySection
                        task={task}
                        setTask={setTask}
                        authorsAr={authorsAr}
                        userId={userId}
                        locked={locked}
                        setLocationToDelete={setLocationToDelete}
                        marks={locationMarks}
                    />

                    {/* What whoever it's for hands in, while they're working on it. */}
                    {isOnTask && !ownHandInRecorded && ['PENDING', 'IN_PROGRESS'].includes(task.status) && (
                        <TaskSubmissionForm
                            pendingFiles={pendingFiles}
                            onAddFiles={handleFiles}
                            onRemoveFile={removePendingFile}
                            uploading={uploading}
                            costName={costName}
                            setCostName={setCostName}
                            companyId={task.companyId}
                            taskId={task.id}
                            clientId={task.clientId ?? null}
                            cost={cost}
                            setCost={setCost}
                            onAddCost={handleAddCost}
                            listOnly={costNamesFromList}
                            costReceipt={costReceipt}
                            onCostReceipt={handleCostReceipt}
                            onClearCostReceipt={() => setCostReceipt(null)}
                            costEntries={costEntries}
                            onRemoveCostEntry={removeCostEntry}
                            note={note}
                            setNote={setNote}
                            capturingLocation={capturingLocation}
                            locationStatus={locationStatus}
                            onCaptureLocation={handleCaptureLocation}
                            onSaveDraft={() => handleUpload(true)}
                            onSubmitRequest={handleUploadRequest}
                            loadingType={loadingType}
                            locked={locked}
                            shared={requiredAssigneeIds(task.assignees ?? []).length > 1}
                        />
                    )}

                    {/* Handed in or done with: whoever it's for is told where it stands. */}
                    {(!seesOthersTasks || isOnTask) && ['PENDING_CONFIRMATION', 'APPROVED', 'AWAITING_RATING', 'COMPLETED', 'REJECTED'].includes(task.status) && (
                        <Card>
                            <p className="ui-hint">{task.status === 'PENDING_CONFIRMATION' ? t('pending_confirmation_msg') : t('task_finalized_msg')}</p>
                        </Card>
                    )}
                </>
            )}

            <Dialog
                open={!!diffField}
                onClose={() => setDiffField(null)}
                title={diffField === 'title' ? t('title_changes_title') : t('description_changes_title')}
                actions={<Button onClick={() => setDiffField(null)}>{t('close')}</Button>}
            >
                {/* The text keeps its own direction, which DiffViewer sets (DESIGN.md §5.5, "What an edit changed"). */}
                {diffField && latestChanges && latestChanges[diffField] && (
                    <DiffViewer oldText={latestChanges[diffField].from} newText={latestChanges[diffField].to} />
                )}
            </Dialog>

            <TaskEditDetailsModal
                isOpen={isEditing}
                onClose={() => setIsEditing(false)}
                onSubmit={handleSaveDetails}
                editForm={editForm}
                setEditForm={setEditForm}
                editFieldErrors={editFieldErrors}
                setEditFieldErrors={setEditFieldErrors}
                task={task}
            />

            <TaskTransferModal
                taskId={task.id}
                task={task}
                timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}
                isOpen={isTransferModalOpen}
                onClose={() => setIsTransferModalOpen(false)}
                people={transferPeople && peopleInOrder(transferPeople, locale)}
                onRetry={() => { setRetryingPeople(true); setPeopleTries(n => n + 1) }}
                retrying={retryingPeople}
                transferAssigneeIds={transferAssigneeIds}
                setTransferAssigneeIds={setTransferAssigneeIds}
                transferring={transferring}
                onTransfer={handleTransfer}
            />

            {initialTask.renews && <FinishRenewalDialog open={finishingRenewal} record={initialTask.renews} onClose={() => setFinishingRenewal(false)} onFinish={renewal => handleUpload(false, false, renewal)} />}
            <TaskConfirmModals
                showDeleteConfirm={showDeleteConfirm}
                setShowDeleteConfirm={setShowDeleteConfirm}
                onDelete={handleDelete}

                isReviewModalOpen={isReviewModalOpen}
                setIsReviewModalOpen={setIsReviewModalOpen}
                reviewAction={reviewAction}
                submittingReview={submittingReview}
                onSubmitReview={() => submitReview()}

                showSubmitConfirm={showSubmitConfirm}
                setShowSubmitConfirm={setShowSubmitConfirm}
                onConfirmSubmit={() => { void handleUpload(false) }}

                itemToDelete={itemToDelete}
                setItemToDelete={setItemToDelete}
                onConfirmDeleteItem={confirmDeleteItem}

                locationToDelete={locationToDelete}
                setLocationToDelete={setLocationToDelete}
                onConfirmDeleteLocation={confirmDeleteLocation}

            />
            {mayReturnToProgress && !hasReimbursements && showRevertConfirm && <ReturnToProgressDialog kind="task" item={task}
                revertUrl={() => `/api/tasks/${task.id}/revert`} timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}
                onClose={() => setShowRevertConfirm(false)} />}
            {/* Drawn only while open, so it reads the clock as it opens (review on PR 477). */}
            {mayExtendThis && extending && (
                <ExtendDeadlineDialog item={task} endpoint={() => `/api/tasks/${task.id}/extend`} timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}
                    now={clock} open={extending} onClose={() => setExtending(false)} />
            )}
            {mayAskTime && askingTime && (
                <AskMoreTime item={task} askUrl={() => `/api/tasks/${task.id}/more-time`} timeZone={task.company?.timezone || DEFAULT_TIME_ZONE}
                    now={clock} open={askingTime} onClose={() => setAskingTime(false)} />
            )}
        </>
    )
    return <div className={nested ? "ui-nested-task-body" : "ui-page"}>{content}</div>
}

const NO_NAMES: Record<string, string> = {}

/** Who changed the task last, said to whoever it's for. */
function LastEditLine({ task, authorsAr = NO_NAMES }: { task: any; authorsAr?: Record<string, string> }) {
    const { t, locale } = useLanguage()
    const lastEdit = [...(Array.isArray(task.comments) ? task.comments : [])].reverse().find((l: any) => l.type === 'TASK_EDITED')
    const editedBy = (lastEdit && logAuthor(lastEdit, authorsAr, locale)) || t('an_admin')
    return <p>{t('task_updated_msg').replace('{author}', editedBy)}</p>
}

/**
 * The notes on a task, newest first: everything in its log that isn't a cost
 * or a location, which have blocks of their own. The SectionBoundary around
 * it means a malformed log costs only this block, not the page.
 */
function TaskCommentsLog({ task, authorsAr = NO_NAMES, userId, locked, onDeleteNote }: {
    task: any
    authorsAr?: Record<string, string>
    userId: string
    /** Past its deadline, for whoever does it: a note stays. */
    locked: boolean
    onDeleteNote: (date: string) => void
}) {
    const { t, locale } = useLanguage()
    const canEditTask = useCan().can('tasks.edit')
    const logs = Array.isArray(task.comments) ? task.comments : []
    const regularLogs = logs.filter((l: any) => l.type !== 'COST_ADDITION' && l.type !== 'LOCATION_ADDED')
    if (regularLogs.length === 0) return null

    return (
        <Card title={t('comments_notes_title')}>
            <ol className="ui-notes">
                {[...regularLogs].reverse().map((log: any, i: number) => (
                    <li key={`${log.date || log.createdAt}-${i}`}>
                        <div className="ui-note-head">
                            <strong><bdi>{logAuthor(log, authorsAr, locale)}</bdi></strong>
                            <span className="ui-hint"><SafeDate date={log.date || log.createdAt} locale={locale} /></span>
                            {log.type === 'SUBMISSION_NOTE' && task.status === 'IN_PROGRESS' && !locked && (log.authorId === userId || canEditTask) && (
                                <Button size="sm" variant="quiet" icon={TrashIcon} onClick={() => onDeleteNote(log.date)}>{t('delete')}</Button>
                            )}
                        </div>
                        {/* An edit, an extension and a transfer have no words of their own: each is said as one;
                            an extension with its new date and the reason given (§7.34, 34a-2); a transfer with
                            who left it and who joined it, and the reason given (task transfer in place). */}
                        {log.text
                            ? <p className="ui-note-text" dir="auto">{log.text}</p>
                            : log.type === 'TASK_EDITED' ? <p className="ui-note-text ui-hint">{t('task_log_edited')}</p>
                            : log.type === 'TASK_TRANSFERRED' ? <TransferLogLine log={log} />
                            : Object.prototype.hasOwnProperty.call(PART_LOG_KEYS, log.type) ? <PartLogLine log={log} />
                            : log.type === 'TASK_EXTENDED' && <>
                                <p className="ui-note-text">{t('task_log_extended').split('{date}')[0]}<SafeDate date={log.to} locale={locale} />{t('task_log_extended').split('{date}')[1]}</p>
                                {log.reason && <p className="ui-note-text" dir="auto">{t('obligation_history_reason').split('{reason}')[0]}<bdi>{log.reason}</bdi>{t('obligation_history_reason').split('{reason}')[1]}</p>}
                            </>}
                    </li>
                ))}
            </ol>
        </Card>
    )
}

/**
 * A transfer in a task's log (task transfer in place): who left it and who
 * joined it, by their names in the page's language as they were then, and
 * the reason given.
 */
function TransferLogLine({ log }: { log: { from?: PersonNames[]; to?: PersonNames[]; reason?: string } }) {
    const { t, locale } = useLanguage()
    const list = (people: PersonNames[] | undefined) => (Array.isArray(people) ? people : []).map(person => personName(person, locale)).join(locale === 'ar' ? '، ' : ', ')
    const from = list(log.from)
    const to = list(log.to)
    const key = from && to ? 'task_log_transferred' : to ? 'task_log_transferred_to' : 'task_log_transferred_from'
    return <>
        <p className="ui-note-text">{fillNodes(t(key), { from: <bdi>{from}</bdi>, to: <bdi>{to}</bdi> })}</p>
        {log.reason && <p className="ui-note-text" dir="auto">{fillNodes(t('obligation_history_reason'), { reason: <bdi>{log.reason}</bdi> })}</p>}
    </>
}

/** The part someone taken off the task hands in, and what was decided about it (task transfer in place, PR 2). */
const PART_LOG_KEYS: Record<string, TranslationKey> = {
    PART_SUBMITTED: 'task_log_part_submitted',
    PART_APPROVED: 'task_log_part_approved',
    PART_REJECTED: 'task_log_part_rejected',
    PART_CLOSED: 'task_log_part_closed',
}

/**
 * A part in a task's log: whose it was, by their name in the page's language
 * as it was then, with the note handed in or the reason it was returned.
 */
function PartLogLine({ log }: { log: { type: string; person?: PersonNames; note?: string; reason?: string } }) {
    const { t, locale } = useLanguage()
    const name = log.person ? personName(log.person, locale) : ''
    const words = log.note || log.reason
    return <>
        <p className="ui-note-text">{fillNodes(t(PART_LOG_KEYS[log.type]), { name: <bdi>{name}</bdi> })}</p>
        {log.reason
            ? <p className="ui-note-text" dir="auto">{fillNodes(t('obligation_history_reason'), { reason: <bdi>{log.reason}</bdi> })}</p>
            : words && <p className="ui-note-text" dir="auto">{words}</p>}
    </>
}

/** A sentence with its {blanks} filled by nodes, in the blanks' own order. */
function fillNodes(sentence: string, values: Record<string, ReactNode>) {
    return sentence.split(/(\{[a-z]+\})/).map((part, i) => {
        const name = /^\{([a-z]+)\}$/.exec(part)?.[1]
        return <Fragment key={i}>{name !== undefined && name in values ? values[name] : part}</Fragment>
    })
}
