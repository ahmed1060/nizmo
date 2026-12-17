type HandInEvent = {
    assigneeId: string
    submittedAt: string | null
    carried?: true
    resubmission?: true
    late?: true
    note?: string
    assigneeName?: string
    /** On a resubmission: when it was asked for and what needs fixing (§7.52 follow-up). */
    askedAt?: string
    reason?: string
}

export function handInHistory(saved: unknown): HandInEvent[] {
    if (!Array.isArray(saved)) return []
    return saved.filter((event): event is HandInEvent => event !== null && typeof event === "object"
        && typeof event.assigneeId === "string"
        && (typeof event.submittedAt === "string" || event.submittedAt === null))
}

export function latestHandIns(saved: unknown) {
    return new Map(handInHistory(saved).map(event => [event.assigneeId, event]))
}

export function countsAsHandIn(event: HandInEvent | undefined): boolean {
    return !!(event?.submittedAt || event?.carried)
}

/** Call while holding the parent work row so the final hand-in is decided once. */
export function recordAssigneeHandIn(saved: unknown, assigneeIds: string[], userId: string, now: Date, options: { late?: boolean; note?: string; assigneeName?: string } = {}) {
    if (!assigneeIds.includes(userId)) return null
    const submitted = latestHandIns(saved)
    if (countsAsHandIn(submitted.get(userId))) return null
    const event: HandInEvent = { assigneeId: userId, submittedAt: now.toISOString(), ...(options.late && { late: true }), ...(options.note && { note: options.note }), ...(options.assigneeName && { assigneeName: options.assigneeName }) }
    submitted.set(userId, event)
    return {
        history: [...handInHistory(saved), event],
        complete: assigneeIds.every(id => countsAsHandIn(submitted.get(id))),
    }
}

/** Clear current submissions for these people and retain the earlier events. */
export function requestAssigneeHandIns(saved: unknown, assigneeIds: string[]) {
    return [...handInHistory(saved), ...assigneeIds.map(assigneeId => ({ assigneeId, submittedAt: null }))]
}

export function hasOpenResubmissions(saved: unknown, assignees: readonly { id: string }[]): boolean {
    const latest = latestHandIns(saved)
    return requiredAssigneeIds(assignees).some(id => latest.get(id)?.resubmission === true)
}

export function requiredAssigneeIds(assignees: readonly { id: string; status?: string }[]): string[] {
    return assignees.filter(person => person.status !== "DELETED").map(person => person.id)
}

export function resubmissionCandidates(work: { status: string; assigneeHandIns?: unknown; assignees: readonly { id: string; status?: string }[] }) {
    const latest = latestHandIns(work.assigneeHandIns)
    if (work.status === "IN_PROGRESS" && !hasOpenResubmissions(work.assigneeHandIns, work.assignees)) return []
    return work.assignees.filter(person => person.status !== "DELETED"
        && (work.status !== "IN_PROGRESS" || countsAsHandIn(latest.get(person.id)))).map(person => person.id)
}

export function reopenAssigneeHandIns(saved: unknown, assigneeIds: string[], selected: string[], alreadyInProgress: boolean, asked?: { at: Date; reason: string }) {
    const history = handInHistory(saved)
    if (!alreadyInProgress) {
        const latest = latestHandIns(history)
        // A decision can predate individual hand-ins. Carry its acceptance
        // forward for unselected people, with no fabricated hand-in timestamp.
        for (const assigneeId of assigneeIds) {
            if (!selected.includes(assigneeId) && !countsAsHandIn(latest.get(assigneeId))) {
                history.push({ assigneeId, submittedAt: null, carried: true })
            }
        }
    }
    return [...history, ...selected.map((assigneeId): HandInEvent => ({
        assigneeId, submittedAt: null, resubmission: true,
        ...(asked && { askedAt: asked.at.toISOString(), reason: asked.reason }),
    }))]
}

export function reassignedHandIns(saved: unknown, before: string[], after: string[], status: string, now: Date) {
    const added = after.filter(id => !before.includes(id))
    const removed = before.filter(id => !after.includes(id))
    if ((!added.length && !removed.length) || !["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"].includes(status)) return null
    const history = status === "PENDING_CONFIRMATION"
        ? reopenAssigneeHandIns(saved, before, [], false)
        : handInHistory(saved)
    const latest = latestHandIns(history)
    const last = after.every(id => !added.includes(id) && countsAsHandIn(latest.get(id)))
    const nextStatus = after.length > 0 && last ? "PENDING_CONFIRMATION" : status === "PENDING" ? "PENDING" : "IN_PROGRESS"
    return {
        assigneeHandIns: requestAssigneeHandIns(history, [...removed, ...added]),
        status: nextStatus,
        ...(nextStatus === "PENDING_CONFIRMATION" && status !== nextStatus && { handedInAt: now }),
    }
}

/**
 * What handing a task over to someone else does to the task left behind
 * (§7.52). One of its people handing it over hands in their own part: the
 * task goes to Pending confirmation only when that was the last hand-in it
 * waited for, and otherwise stays In progress for the others. Their part
 * already handed in, nothing changes. Someone who isn't one of its people
 * hands the whole task in as it stands, as before (34a-3).
 * Call while holding the task's row, as the hand-in is decided once.
 */
export function transferHandIn(task: {
    status: string
    deadline: Date
    assigneeHandIns?: unknown
    assignees: readonly { id: string; status?: string }[]
}, userId: string, now: Date, userName?: string | null): {
    status?: "PENDING_CONFIRMATION" | "IN_PROGRESS"
    handedInAt?: Date
    assigneeHandIns?: HandInEvent[]
} {
    const required = requiredAssigneeIds(task.assignees)
    if (!required.includes(userId)) {
        return { status: "PENDING_CONFIRMATION", handedInAt: now }
    }
    const handIn = recordAssigneeHandIn(task.assigneeHandIns, required, userId, now, {
        late: now.getTime() > task.deadline.getTime(), ...(userName ? { assigneeName: userName } : {}),
    })
    if (!handIn) return {}
    if (handIn.complete) return { assigneeHandIns: handIn.history, status: "PENDING_CONFIRMATION", handedInAt: now }
    return { assigneeHandIns: handIn.history, ...(task.status === "PENDING" ? { status: "IN_PROGRESS" as const } : {}) }
}
