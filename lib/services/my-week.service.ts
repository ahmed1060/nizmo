import { prisma } from "@/lib/prisma"
import { sessionHasModule } from "@/lib/features/require"
import type { Actor } from "@/lib/permissions/can"
import { countingDeadline, countingWithin, isOverdue, overdueWork } from "@/lib/deadline-extension"
import { startOfDayIn } from "@/lib/time"

export type WeekItem = { kind: "task" | "obligation"; id: string; title: string; status: string; due: Date; late: boolean }

type Viewer = Actor & { id: string; companyId?: string | null; featureAccess?: unknown }
type Dated = { id: string; title: string; status: string; deadline: Date; extendedTo: Date | null }

/** Still to be done or decided. A rejected task is sent back to be done again; a rejected or archived obligation isn't. */
const UNFINISHED = {
    task: { notIn: ["COMPLETED", "APPROVED", "AWAITING_RATING"] },
    obligation: { in: ["PENDING", "IN_PROGRESS", "PENDING_CONFIRMATION"] },
} as const
const LATE_SHOWN = 3
const DAY = 24 * 60 * 60 * 1000

/**
 * Someone's own tasks and obligations due from the start of today to the end
 * of the seventh day on their company's calendar, nearest first
 * (LATER_CHANGES_PLAN.md §7.74), by the date that counts, once extended. What
 * was due earlier today and waits for a decision is among them; what's
 * overdue is said as overdue instead.
 *
 * With `late`, their longest overdue first, and how many more there are: for
 * whoever's overdue list is their team's or the company's, where their own
 * would be lost among everyone's.
 *
 * Null where the company's package has neither; what it leaves out isn't read.
 */
export async function myWeek(viewer: Viewer, { late, timeZone, now = new Date() }: { late: boolean; timeZone: string; now?: Date }): Promise<{ items: WeekItem[]; moreLate: number } | null> {
    const has = { task: sessionHasModule({ user: viewer }, "TASKS"), obligation: sessionHasModule({ user: viewer }, "OBLIGATIONS") }
    if (!has.task && !has.obligation) return null
    const start = startOfDayIn(now, timeZone)
    // Six hours into the eighth day, whichever way a clock change moved it, then back to its start.
    const end = startOfDayIn(new Date(start.getTime() + 7 * DAY + DAY / 4), timeZone)
    const select = { id: true, title: true, status: true, deadline: true, extendedTo: true } as const

    const read = async (kind: WeekItem["kind"], isLate: boolean): Promise<WeekItem[]> => {
        if (!has[kind]) return []
        const own = { assignees: { some: { id: viewer.id } } }
        const rows: Dated[] = kind === "task"
            ? await prisma.task.findMany({ where: { ...own, AND: [isLate ? overdueWork(now) : { ...countingWithin(start, end), status: { notIn: [...UNFINISHED.task.notIn] } }] }, select })
            : await prisma.obligation.findMany({ where: { ...own, AND: [isLate ? overdueWork(now) : { ...countingWithin(start, end), status: { in: [...UNFINISHED.obligation.in] } }] }, select })
        return rows
            .filter(r => isLate || !isOverdue(r, now.getTime()))
            .map(r => ({ kind, id: r.id, title: r.title, status: r.status, due: countingDeadline(r), late: isLate }))
    }
    const both = async (isLate: boolean) => (await Promise.all([read("task", isLate), read("obligation", isLate)])).flat()
        .sort((a, b) => a.due.getTime() - b.due.getTime())
    const [overdue, week] = await Promise.all([late ? both(true) : Promise.resolve([]), both(false)])
    return { items: [...overdue.slice(0, LATE_SHOWN), ...week], moreLate: Math.max(0, overdue.length - LATE_SHOWN) }
}
