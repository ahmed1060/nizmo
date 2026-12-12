type HandInEvent = {
    assigneeId: string
    submittedAt: string | null
}

function handInHistory(saved: unknown): HandInEvent[] {
    if (!Array.isArray(saved)) return []
    return saved.filter((event): event is HandInEvent => event !== null && typeof event === "object"
        && typeof event.assigneeId === "string"
        && (typeof event.submittedAt === "string" || event.submittedAt === null))
}

export function latestHandIns(saved: unknown) {
    return new Map(handInHistory(saved).map(event => [event.assigneeId, event.submittedAt]))
}

/** Call while holding the parent work row so the final hand-in is decided once. */
export function recordAssigneeHandIn(saved: unknown, assigneeIds: string[], userId: string, now: Date) {
    if (!assigneeIds.includes(userId)) return null
    const submitted = latestHandIns(saved)
    if (submitted.get(userId)) return null
    submitted.set(userId, now.toISOString())
    return {
        history: [...handInHistory(saved), { assigneeId: userId, submittedAt: now.toISOString() }],
        complete: assigneeIds.every(id => !!submitted.get(id)),
    }
}

/** Clear the current submissions for the selected people without losing their earlier hand-ins. */
export function requestAssigneeHandIns(saved: unknown, assigneeIds: string[]) {
    return [...handInHistory(saved), ...assigneeIds.map(assigneeId => ({ assigneeId, submittedAt: null }))]
}
