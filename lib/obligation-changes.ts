/**
 * What an obligation's update changed, for its audit log
 * (LATER_CHANGES_PLAN.md §7.33, 33c-4). It kept the request as sent, which
 * said what was asked for, not what was saved: a rejection before its
 * deadline read "Rejected" though it was saved In progress, and every file
 * kept was listed again. Now: the status as saved, from and to; the people
 * added and taken off, by id, as other logs keep them; the files added and
 * taken off, by name; the rejection's reason. Nothing that didn't change.
 */

type Attachment = { name?: string; url?: string } | string
export type ObligationState = { status: string; assigneeIds: string[]; attachments: Attachment[] }

const addressOf = (a: Attachment) => typeof a === "string" ? a : a.url ?? a.name ?? ""
const nameOf = (a: Attachment) => typeof a === "string" ? a : a.name || a.url || ""

export function obligationChanges(before: ObligationState, after: ObligationState, rejectionReason?: string | null): Record<string, unknown> {
    const changes: Record<string, unknown> = {}
    if (before.status !== after.status) changes.status = { from: before.status, to: after.status }
    const added = after.assigneeIds.filter(id => !before.assigneeIds.includes(id))
    const removed = before.assigneeIds.filter(id => !after.assigneeIds.includes(id))
    if (added.length) changes.assigneesAdded = added
    if (removed.length) changes.assigneesRemoved = removed
    const was = before.attachments.map(addressOf), is = after.attachments.map(addressOf)
    const filesAdded = after.attachments.filter(a => !was.includes(addressOf(a))).map(nameOf)
    const filesRemoved = before.attachments.filter(a => !is.includes(addressOf(a))).map(nameOf)
    if (filesAdded.length) changes.attachmentsAdded = filesAdded
    if (filesRemoved.length) changes.attachmentsRemoved = filesRemoved
    if (rejectionReason) changes.rejectionReason = rejectionReason
    return changes
}
