/**
 * The part each person taken off a task in a transfer hands in (task transfer
 * in place, PR 2): their costs and check-ins on it, as they left them. They
 * hand it in, a reviewer approves it, and their costs are paid then, not at
 * the task's own review. A reviewer may send it back with a reason, and the
 * transfer stands; or close one not handed in, for them. Kept on the task as
 * Task.formerParts, by person, beside its other per-person JSON. A transfer
 * opens one for each person it takes off. Someone taken off before parts
 * were kept has none, and is paid with the task as then, unless they hand
 * theirs in. No imports: pages read it.
 */
export type PartStatus = "OPEN" | "SUBMITTED" | "APPROVED" | "REJECTED"

export type FormerPart = {
    status: PartStatus
    /** When they were taken off, which opened it. */
    openedAt?: string
    note?: string
    submittedAt?: string
    decidedAt?: string
    decidedById?: string
    decidedByName?: string
    /** Why it was sent back. */
    reason?: string
    /** Closed by a reviewer, not handed in. */
    closed?: boolean
    /** Closed with the task's approval: nothing of theirs was left to pay. */
    withTask?: boolean
    /**
     * When they were put back on it, their part approved: what they spent
     * before stays their part's, paid or payable as it is.
     */
    rejoinedAt?: string
}

const STATUSES: readonly string[] = ["OPEN", "SUBMITTED", "APPROVED", "REJECTED"]

/** Every part on the task, by person; anything unreadable is left out. */
export function partsOf(value: unknown): Record<string, FormerPart> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    const parts: Record<string, FormerPart> = {}
    for (const [person, part] of Object.entries(value as Record<string, unknown>)) {
        if (person !== "__proto__" && part && typeof part === "object" && STATUSES.includes((part as any).status)) parts[person] = part as FormerPart
    }
    return parts
}

/** Someone's part: open until they hand it in. */
export function partOf(value: unknown, person: string): FormerPart {
    const parts = partsOf(value)
    return Object.prototype.hasOwnProperty.call(parts, person) ? parts[person] : { status: "OPEN" }
}

/** Approved, or closed for them: their costs are payable. */
export function partSettled(value: unknown, person: string): boolean {
    return partOf(value, person).status === "APPROVED"
}

/**
 * Whether someone has a part kept and not approved yet. Someone with none
 * (taken off before parts were kept) waits on nothing: they're paid with the
 * task, as they were then.
 */
export function partPending(value: unknown, person: string): boolean {
    const parts = partsOf(value)
    return Object.prototype.hasOwnProperty.call(parts, person) && parts[person].status !== "APPROVED"
}

/**
 * Whether someone's share of the task waits on their part: taken off it, and
 * their part not approved yet. Until it is, their share isn't paid.
 */
export function shareWaitsOnPart(value: unknown, formerIds: readonly string[], person: string): boolean {
    return formerIds.includes(person) && partPending(value, person)
}

/**
 * Whether someone taken off the task may still add to their part: open, or
 * sent back to them. Handed in or approved, it's as the reviewer sees it.
 */
export function partTakesCosts(value: unknown, person: string): boolean {
    const parts = partsOf(value)
    const part = Object.prototype.hasOwnProperty.call(parts, person) ? parts[person] : null
    return part?.status === "OPEN" || part?.status === "REJECTED"
}

/**
 * Whether a cost is held by its author's part: handed in or approved, what
 * was on it stays as it was handed in, and isn't taken off. For someone put
 * back on the task after their part was approved, only what they spent
 * before then; what they spend since is the work's.
 */
export function partHoldsCost(value: unknown, author: string | null | undefined, addedAt: Date | string | null | undefined): boolean {
    if (!author) return false
    const parts = partsOf(value)
    const part = Object.prototype.hasOwnProperty.call(parts, author) ? parts[author] : null
    if (part?.status === "SUBMITTED") return true
    if (part?.status !== "APPROVED") return false
    if (!part.rejoinedAt) return true
    const back = new Date(part.rejoinedAt).getTime()
    const at = addedAt ? new Date(addedAt).getTime() : NaN
    // Not known to be after they came back, it's their part's.
    return Number.isNaN(back) || Number.isNaN(at) || at <= back
}

/**
 * Those on the task now who were put back on it after their part was
 * approved, with when: what they spent until then is their part's.
 */
export function rejoinedOf(value: unknown, assigneeIds: readonly string[]): { person: string; at: Date }[] {
    const parts = partsOf(value)
    return assigneeIds.flatMap(person => {
        const part = Object.prototype.hasOwnProperty.call(parts, person) ? parts[person] : null
        const at = part?.status === "APPROVED" && part.rejoinedAt ? new Date(part.rejoinedAt) : null
        return at && !Number.isNaN(at.getTime()) ? [{ person, at }] : []
    })
}

/**
 * Whether a task marked paid was paid only for what those named spent for
 * their parts (everyone taken off it, and anyone put back on with nothing
 * spent since):
 * approved with every share of its cost theirs, each paid with their part,
 * and nothing of the work's own (a share of the people on it, or a cost not
 * split by person). Returning the work, it isn't paid any more.
 */
export function paidOnlyForParts(task: { paymentStatus: string; totalCost: unknown; memberCosts: unknown }, formerIds: readonly string[]): boolean {
    if (task.paymentStatus !== "PAID" || formerIds.length === 0) return false
    const value = task.memberCosts
    const shares = value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : []
    if (shares.length === 0) return false
    const piastres = (amount: unknown) => Math.round(Number(amount) * 100) || 0
    const split = shares.reduce((sum, [, amount]) => sum + Math.max(piastres(amount), 0), 0)
    if (piastres(task.totalCost) > split) return false
    return shares.every(([person, amount]) => formerIds.includes(person) || piastres(amount) <= 0)
}

/** A cost still to be made payable, as a task's review makes them: not paid from an advance in full. */
export function costStillToPay(cost: { payableAt: Date | null; reimbursement?: unknown; amount: { gt(other: unknown): boolean }; fromAdvance: unknown }): boolean {
    return !cost.payableAt && !cost.reimbursement && cost.amount.gt(cost.fromAdvance)
}
