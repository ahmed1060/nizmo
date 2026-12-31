import type { Prisma } from "@prisma/client"
import { isFilterPeriod } from "@/lib/appraisal-period"
import { OBLIGATIONS_AWAITING_RATING, OBLIGATIONS_COMPLETED, TASKS_AWAITING_RATING, TASKS_COMPLETED } from "@/lib/completed-work"
import { isValidTaskStatus } from "@/lib/valid-enums"

/**
 * The archive of the Tasks and Obligations lists (UI_PLAN.md §4.9; DESIGN.md
 * §5.4): work that's over, its rating included, out of the way of what isn't.
 * Completed and rejected work is there. Approved work waits for its costs to
 * be paid, and unrated work for its rating, so both stay on the list. A task
 * group moves as one, once it's finished and everything in it is over.
 *
 * A status picked shows everything with it, wherever its group is, so a
 * number that opens the list on a status finds all it counted. No database here.
 */

/** The task groups finished, which the Tasks archive's status filter has and no task's status is. */
export const FINISHED = "FINISHED"
/** Each view's statuses, in the order its filter offers them. */
export const LISTED_STATUSES = ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING"]
export const ARCHIVED_STATUSES = ["COMPLETED", "REJECTED"]

/**
 * The Tasks list with its archive in it, in the address's `archive`: what the
 * Super Admin's Total tasks counts (LATER_CHANGES_PLAN.md §7.74). A status
 * picked has both anyway.
 */
export const WITH_ARCHIVE = "all"

/** Whether an address shows the archive: asked for, or on what only it has, as a number's link to completed work is. */
export function showsArchive({ archive, status, completed }: { archive?: string | null; status?: string | null; completed?: string | null }): boolean {
    if (isFilterPeriod(completed)) return true
    return status ? status === FINISHED || ARCHIVED_STATUSES.includes(status) : archive === "1"
}

/** The same of an address's own parameters. */
export const archiveAt = (address: { get(name: string): string | null }) =>
    showsArchive({ archive: address.get("archive"), status: address.get("status"), completed: address.get("completed") })

const TASK_OVER: Prisma.TaskWhereInput = { OR: [TASKS_COMPLETED, { status: "REJECTED" }] }
/** The original task of a group that's finished, with nothing in it still to rate. */
const GROUP_OVER: Prisma.TaskWhereInput = { AND: [TASK_OVER, { nestedFinishedAt: { not: null } }, { nestedTasks: { every: TASK_OVER } }] }
const IN_GROUP_OVER: Prisma.TaskWhereInput = { nestedUnderTaskId: { not: null }, nestedUnder: GROUP_OVER }

const TASKS_ARCHIVED: Prisma.TaskWhereInput = {
    OR: [
        { AND: [TASK_OVER, { nestedUnderTaskId: null }, { nestedTasks: { none: {} } }] },
        { AND: [GROUP_OVER, { nestedUnderTaskId: null }] },
        IN_GROUP_OVER,
    ],
}
const GROUPS_ARCHIVED: Prisma.TaskWhereInput = { OR: [{ AND: [GROUP_OVER, { nestedTasks: { some: {} } }] }, IN_GROUP_OVER] }
const OBLIGATIONS_ARCHIVED: Prisma.ObligationWhereInput = { OR: [OBLIGATIONS_COMPLETED, { status: "REJECTED" }] }

/** The tasks a view shows with no status picked. */
export const tasksIn = (archive: boolean): Prisma.TaskWhereInput => archive ? TASKS_ARCHIVED : { NOT: TASKS_ARCHIVED }
export const obligationsIn = (archive: boolean): Prisma.ObligationWhereInput => archive ? OBLIGATIONS_ARCHIVED : { NOT: OBLIGATIONS_ARCHIVED }

/** The tasks with a status as they show it; null for one that's no status of a task. */
export function tasksWithStatus(status: string): Prisma.TaskWhereInput | null {
    if (status === "COMPLETED") return TASKS_COMPLETED
    if (status === "AWAITING_RATING") return TASKS_AWAITING_RATING
    if (status === FINISHED) return GROUPS_ARCHIVED
    return isValidTaskStatus(status) ? { status } : null
}

/** An obligation's status is a plain word in the database, so one there isn't finds none. */
export function obligationsWithStatus(status: string): Prisma.ObligationWhereInput {
    if (status === "COMPLETED") return { AND: [OBLIGATIONS_COMPLETED, { status }] }
    if (status === "AWAITING_RATING") return OBLIGATIONS_AWAITING_RATING
    return { status }
}
