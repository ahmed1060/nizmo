import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { sessionHasModule } from "@/lib/features/require"
import type { Actor } from "@/lib/permissions/can"
import { and } from "@/lib/team-scope"
import { countingDeadline, countingWithin, overdueWork } from "@/lib/deadline-extension"
import { startOfDayIn } from "@/lib/time"

export type WeekItem = { kind: "task" | "obligation"; id: string; title: string; status: string; due: Date; late: boolean }

type Viewer = Actor & { id: string; companyId?: string | null; featureAccess?: unknown }
type Dated = { id: string; title: string; status: string; deadline: Date; extendedTo: Date | null }

/** Nothing left to do on it. */
const DONE = ["COMPLETED", "APPROVED", "AWAITING_RATING"] as const
const LATE_SHOWN = 3
const DAY = 24 * 60 * 60 * 1000

/**
 * Someone's own tasks and obligations due from now to the end of the seventh
 * day on their company's calendar, today among them, nearest first
 * (LATER_CHANGES_PLAN.md §7.74), by the date that counts, once extended.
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
    // Six hours into the eighth day, whichever way a clock change moved it, then back to its start.
    const end = startOfDayIn(new Date(startOfDayIn(now, timeZone).getTime() + 7 * DAY + DAY / 4), timeZone)
    const select = { id: true, title: true, status: true, deadline: true, extendedTo: true } as const

    const read = async (kind: WeekItem["kind"], when: object): Promise<Dated[]> => {
        if (!has[kind]) return []
        const where: Prisma.TaskWhereInput & Prisma.ObligationWhereInput = { assignees: { some: { id: viewer.id } } }
        and(where, when)
        return kind === "task" ? prisma.task.findMany({ where, select }) : prisma.obligation.findMany({ where, select })
    }
    const both = async (when: object, isLate: boolean): Promise<WeekItem[]> => {
        const [tasks, obligations] = await Promise.all([read("task", when), read("obligation", when)])
        const item = (kind: WeekItem["kind"]) => (r: Dated): WeekItem => ({ kind, id: r.id, title: r.title, status: r.status, due: countingDeadline(r), late: isLate })
        return [...tasks.map(item("task")), ...obligations.map(item("obligation"))].sort((a, b) => a.due.getTime() - b.due.getTime())
    }
    const [overdue, week] = await Promise.all([
        late ? both(overdueWork(now), true) : Promise.resolve([]),
        both({ ...countingWithin(now, end), status: { notIn: [...DONE] } }, false),
    ])
    return { items: [...overdue.slice(0, LATE_SHOWN), ...week], moreLate: Math.max(0, overdue.length - LATE_SHOWN) }
}
