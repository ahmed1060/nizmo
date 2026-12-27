import { prisma } from "@/lib/prisma"
import { sessionHasModule } from "@/lib/features/require"
import type { Actor } from "@/lib/permissions/can"
import { countingDeadline, overdueWork } from "@/lib/deadline-extension"
import { obligationsDueInWeek, tasksDueInWeek } from "@/lib/due-week"

export type WeekItem = { kind: "task" | "obligation"; id: string; title: string; status: string; due: Date; late: boolean }

type Viewer = Actor & { id: string; companyId?: string | null; featureAccess?: unknown }
type Dated = { id: string; title: string; status: string; deadline: Date; extendedTo: Date | null }

const LATE_SHOWN = 3

/**
 * Someone's own tasks and obligations due from the start of today to the end
 * of the seventh day on their company's calendar, nearest first
 * (LATER_CHANGES_PLAN.md §7.74), by the date that counts, once extended. What
 * was due earlier today and waits for a decision is among them; what's
 * overdue is said as overdue instead. Its links open the lists on the same
 * (lib/due-week.ts).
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
    const select = { id: true, title: true, status: true, deadline: true, extendedTo: true } as const

    const read = async (kind: WeekItem["kind"], isLate: boolean): Promise<WeekItem[]> => {
        if (!has[kind]) return []
        const own = { assignees: { some: { id: viewer.id } } }
        const rows: Dated[] = kind === "task"
            ? await prisma.task.findMany({ where: { ...own, AND: [isLate ? overdueWork(now) : tasksDueInWeek(now, timeZone)] }, select })
            : await prisma.obligation.findMany({ where: { ...own, AND: [isLate ? overdueWork(now) : obligationsDueInWeek(now, timeZone)] }, select })
        return rows.map(r => ({ kind, id: r.id, title: r.title, status: r.status, due: countingDeadline(r), late: isLate }))
    }
    const both = async (isLate: boolean) => (await Promise.all([read("task", isLate), read("obligation", isLate)])).flat()
        .sort((a, b) => a.due.getTime() - b.due.getTime())
    const [overdue, week] = await Promise.all([late ? both(true) : Promise.resolve([]), both(false)])
    return { items: [...overdue.slice(0, LATE_SHOWN), ...week], moreLate: Math.max(0, overdue.length - LATE_SHOWN) }
}
