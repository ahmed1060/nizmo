import type { Prisma } from "@prisma/client"
import { countsAsHandIn, handInHistory, reassignedHandIns, requiredAssigneeIds } from "@/lib/assignee-hand-ins"
import { changesOf } from "@/lib/audit-changes"
import { partsOf } from "@/lib/former-parts"
import { nameInArabic, personName } from "@/lib/names"
import type { RollbackClosed } from "@/lib/rollback"
import { cents } from "@/lib/task-costs"
import { AuditLogService } from "./audit-log.service"
import { holdAssignees } from "./owner.service"
import { closed, detailsOf, itemsOf, standingLatest, type Entry, type RollbackKind } from "./rollback-kind"

/**
 * Rolling back a task's transfer (LATER_CHANGES_PLAN.md §7.66): it goes back
 * to whoever had it, while whoever it went to hasn't worked on it. Once they
 * have, it's transferred back from its page, which keeps their part.
 */

const PERSON = { id: true, companyId: true, status: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const
const TASK = {
    id: true, title: true, status: true, companyId: true, comments: true, attachments: true, assigneeHandIns: true, formerParts: true, recordId: true, renewalSettledAt: true, updatedAt: true,
    nestedUnderTaskId: true, nestedFinishedAt: true, nestedUnder: { select: { nestedFinishedAt: true } },
    assignees: { select: PERSON }, formerAssignees: { select: { ...PERSON, ownerPeriods: { where: { endsAt: null }, select: { id: true } } } },
    costs: { select: { authorId: true } }, checkInPunches: { select: { userId: true } }, missions: { select: { userId: true } },
} as const
type Task = Prisma.TaskGetPayload<{ select: typeof TASK }>
type Transfer = { from: string[]; to: string[]; at: number }
/** `passed`: whoever holds what this transfer passed on, just as it did. */
type Row = { task: Task; removed: Task["formerAssignees"]; added: Task["assignees"]; previous: string[]; passed: string[] }

const idsIn = (value: unknown): string[] => Array.isArray(value) ? value.flatMap(v => typeof v === "string" ? v : typeof v?.id === "string" ? v.id : []) : []
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(id => b.includes(id))

/** The transfers that stand in its history, in order: one rolled back took the one before it away. */
export function transfersOf(comments: unknown): Transfer[] {
    const standing: Transfer[] = []
    for (const c of Array.isArray(comments) ? comments as Record<string, unknown>[] : []) {
        if (c?.type !== "TASK_TRANSFERRED") continue
        if (c.rolledBack) standing.pop()
        else standing.push({ from: idsIn(c.from), to: idsIn(c.to), at: Date.parse(String(c.date)) || 0 })
    }
    return standing
}

/**
 * Who has done something on it since this transfer: a cost, a check-in, a
 * mission, a note or a file, or handed it in, though it was sent back to them
 * since (Codex on PR 600).
 */
function workedSince(task: Task, last: Transfer): string[] {
    const listOf = (value: unknown) => Array.isArray(value) ? value as Record<string, unknown>[] : []
    const since = (date: unknown) => !(Date.parse(String(date)) < last.at)
    return [
        ...task.costs.map(c => c.authorId), ...task.checkInPunches.map(p => p.userId), ...task.missions.map(m => m.userId),
        ...handInHistory(task.assigneeHandIns).filter(e => countsAsHandIn(e) || e.resubmission).map(e => e.assigneeId),
        ...listOf(task.comments).filter(c => ["SUBMISSION_NOTE", "LOCATION_ADDED"].includes(String(c?.type)) && since(c.date)).map(c => String(c.authorId)),
        ...listOf(task.attachments).filter(a => a?.uploadedById && since(a.uploadedAt)).map(a => String(a.uploadedById)),
    ].flatMap(id => id ?? [])
}

/** Why a transfer can't be undone, but for later ones and what's held for the task, or null where it can. */
export function transferClosed(entry: Pick<Entry, "details">, task: Task): RollbackClosed | null {
    const { newAssigneeIds, removedIds } = detailsOf(entry), transfers = transfersOf(task.comments), last = transfers.at(-1)
    if (!["PENDING", "IN_PROGRESS"].includes(task.status) || !last || !same(last.from, idsIn(removedIds)) || !same(task.assignees.map(a => a.id), idsIn(newAssigneeIds))) return "CHANGED"
    if (task.nestedUnder ? task.nestedUnder.nestedFinishedAt : task.nestedFinishedAt) return "GROUP_FINISHED"
    const parts = partsOf(task.formerParts), former = new Map(task.formerAssignees.map(p => [p.id, p]))
    // Someone put back on it had a part of their own, which putting them on changed.
    if (last.to.some(id => parts[id] || transfers.slice(0, -1).some(t => t.from.includes(id)))) return "CHANGED"
    if (last.from.some(id => !former.has(id) || parts[id]?.status !== "OPEN")) return "CHANGED"
    const worked = workedSince(task, last)
    if (last.to.some(id => worked.includes(id))) return "WORKED"
    const atWork = (id: string) => { const p = former.get(id)!; return p.companyId === task.companyId && ["ACTIVE", "OFFLINE"].includes(p.status) && p.ownerPeriods.length === 0 }
    return last.from.every(atWork) ? null : "UNASSIGNABLE"
}

export const TRANSFERS: RollbackKind<Row> = {
    actions: ["TRANSFER_TASK"],
    offered: entry => Array.isArray(detailsOf(entry).newAssigneeIds) && Array.isArray(detailsOf(entry).removedIds),
    async read(db, entries) {
        const ids = itemsOf(entries)
        const [rows, latest, held] = await Promise.all([
            db.task.findMany({ where: { id: { in: ids } }, select: TASK }),
            standingLatest(db, ids, ["TRANSFER_TASK"]),
            db.cashAdvanceEntry.groupBy({ by: ["forTaskId", "userId", "kind"], where: { forTaskId: { in: ids } }, _sum: { amount: true } }),
        ])
        // Custody that passed on with a task, by who it passed to.
        const people = [...new Set(rows.flatMap(t => t.assignees.map(a => a.id)))]
        const passes = people.length ? await db.auditLog.findMany({ where: { action: "TRANSFER_CASH_ADVANCE", entityId: { in: people } }, select: { entityId: true, details: true, createdAt: true } }) : []
        /**
         * Who this transfer passed custody to, or null where it can't go back by
         * itself (Codex on PR 600): it came from several, it went to someone who
         * stays on the task, or what they hold for it isn't only what passed. The
         * minute allows for two clocks.
         */
        const passedTo = (taskId: string, last: Transfer): string[] | null => {
            const sums = new Map<string, number>()
            for (const p of passes) {
                const { taskId: of, fromUserId, amount } = detailsOf(p)
                if (of !== taskId || !last.from.includes(String(fromUserId)) || p.createdAt.getTime() < last.at - 60_000) continue
                sums.set(p.entityId, cents((sums.get(p.entityId) ?? 0) + Number(amount)))
            }
            const asPassed = ([userId, sum]: [string, number]) => {
                const theirs = held.filter(h => h.forTaskId === taskId && h.userId === userId)
                return last.to.includes(userId) && theirs.every(h => h.kind === "TRANSFERRED") && cents(theirs.reduce((all, h) => all + Number(h._sum.amount ?? 0), 0)) === sum
            }
            return sums.size === 0 || (last.from.length === 1 && [...sums].every(asPassed)) ? [...sums.keys()] : null
        }
        const byId = new Map(rows.map(t => [t.id, t]))
        return entry => {
            const task = byId.get(entry.entityId)
            if (!task) return closed("GONE")
            const last = transfersOf(task.comments).at(-1) ?? { from: [], to: [], at: 0 }
            const added = task.assignees.filter(a => last.to.includes(a.id)), removed = task.formerAssignees.filter(p => last.from.includes(p.id))
            const passed = passedTo(task.id, last), about = removed.length > 0 ? removed : added
            const why = latest.get(task.id) !== entry.id ? "CHANGED" : transferClosed(entry, task)
                ?? (passed ? null : "CUSTODY_PASSED")
            return {
                why, row: { task, removed, added, passed: passed ?? [], previous: [...task.assignees.filter(a => !last.to.includes(a.id)).map(a => a.id), ...removed.map(p => p.id)] },
                item: {
                    seenAt: task.updatedAt.toISOString(), will: removed.length > 0 ? "TRANSFER_TASK" : "TRANSFER_TASK_ADDED", purpose: task.title,
                    name: about.map(p => personName(p, "en")).join(", "), nameAr: about.map(p => nameInArabic(p) ?? personName(p, "en")).join("، "),
                },
            }
        }
    },
    // As a transfer holds them: what it's part of, then the task, then who it goes to.
    lock: async (tx, _entry, { task, removed }) => {
        if (task.nestedUnderTaskId) await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${task.nestedUnderTaskId} FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${task.id} FOR UPDATE`
        await holdAssignees(tx, removed.map(p => p.id))
    },
    async undo(entry, { task, removed, added, previous, passed }, { by, reason, name }) {
        const { tx } = by, now = new Date(), current = task.assignees.map(a => a.id)
        const named = (p: Row["added"][number]) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, firstNameAr: p.firstNameAr, lastNameAr: p.lastNameAr })
        const parts = partsOf(task.formerParts)
        for (const p of removed) delete parts[p.id]
        // Their hand-ins as a transfer leaves them: whoever it goes back to owes theirs, and with the rest handed in it's ready for review.
        const owing = requiredAssigneeIds(task.assignees), required = previous.filter(id => !current.includes(id) || owing.includes(id))
        const handIns = reassignedHandIns(task.assigneeHandIns, current, required, task.status, now)
        const ready = handIns?.status === "PENDING_CONFIRMATION"
        const { leaveRenewalAwaiting } = await import("./task.service")
        await tx.task.update({
            where: { id: task.id },
            data: {
                assignees: { set: previous.map(id => ({ id })) },
                formerAssignees: { disconnect: removed.map(p => ({ id: p.id })) },
                formerParts: parts as unknown as Prisma.InputJsonObject,
                comments: [...(Array.isArray(task.comments) ? task.comments : []), {
                    type: "TASK_TRANSFERRED", rolledBack: true, author: name, authorId: by.superAdminId, date: now.toISOString(), from: added.map(named), to: removed.map(named), reason,
                }] as unknown as Prisma.InputJsonArray,
                lastStatusUpdateBy: `SUPER_ADMIN ${name}`,
                ...(handIns ?? {}),
                ...(ready ? await leaveRenewalAwaiting(tx, task, now) : {}),
            } as unknown as Prisma.TaskUpdateInput,
        })
        // What passed on with it comes back, to be confirmed as any custody passed; anything given since to someone it goes back from is theirs, as running custody.
        if (task.companyId) {
            const { CashAdvanceService } = await import("./cash-advance.service")
            const back = removed.length === 1 ? removed[0].id : null
            await CashAdvanceService.followTransfer(tx, {
                companyId: task.companyId, taskId: task.id, current, next: previous, picked: back, mayPass: p => p.id === back || passed.includes(p.id), assertCode: async () => {},
                by: { id: by.superAdminId, name, role: "SUPER_ADMIN" },
            })
        }
        await AuditLogService.log("ROLL_BACK", "TASK", task.id, {
            ...by, ...changesOf({ assigneeIds: current }, { assigneeIds: previous }),
            details: { companyId: task.companyId, title: task.title, rolledBack: entry.action, reason },
        })
        const { NotificationService } = await import("./notification.service")
        const params = { title: task.title }
        if (removed.length > 0) await NotificationService.notifyMany(removed.map(p => p.id), "TASK_ASSIGNED", { key: "notice_task_transfer_back", params }, task.id, tx)
        await NotificationService.notifyMany(added.map(p => p.id), "TASK_TRANSFERRED_AWAY", { key: "notice_task_transfer_undone", params }, task.id, tx)
        if (ready) {
            const { tellTaskReviewers } = await import("./work-notices")
            await tellTaskReviewers(tx, task.id, null, "notice_task_all_handed_in", params)
        }
    },
}
