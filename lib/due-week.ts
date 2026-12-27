import type { Prisma } from "@prisma/client"
import { countingWithin, OPEN_WORK, overdueWork } from "@/lib/deadline-extension"
import { startOfDayIn } from "@/lib/time"

/**
 * What's due in the next seven days (LATER_CHANGES_PLAN.md §7.74): Home's My
 * work this week, and the Tasks and Obligations lists its links open, asked
 * alike, so the two can't disagree. No database here: whoever asks brings it.
 */

/** The lists' status filter for it, which is no status of its own. */
export const DUE_WEEK = "DUE_WEEK"
/** The same with what's overdue, as the section has it for whoever manages others. */
export const DUE_WEEK_OR_LATE = "DUE_WEEK_OR_LATE"

export const isDueWeek = (status: string | null | undefined): status is typeof DUE_WEEK | typeof DUE_WEEK_OR_LATE =>
    status === DUE_WEEK || status === DUE_WEEK_OR_LATE

const DAY = 24 * 60 * 60 * 1000

/** From the start of today to the end of the seventh day, where the company is. */
function sevenDays(now: Date, timeZone: string) {
    const start = startOfDayIn(now, timeZone)
    // Six hours into the eighth day, whichever way a clock change moved it, then back to its start.
    return { start, end: startOfDayIn(new Date(start.getTime() + 7 * DAY + DAY / 4), timeZone) }
}

/**
 * Not finished, and due by the date that counts: still being worked on, from
 * now, as before that it's overdue; waiting for a decision, from the start of
 * today. A rejected task is sent back to be done again, so it's among them; a
 * rejected or archived obligation has nothing left to do.
 */
export function tasksDueInWeek(now: Date, timeZone: string): Prisma.TaskWhereInput {
    const { start, end } = sevenDays(now, timeZone)
    return { OR: [
        { status: { in: OPEN_WORK }, ...countingWithin(now, end) },
        { status: { notIn: [...OPEN_WORK, "COMPLETED", "APPROVED", "AWAITING_RATING"] }, ...countingWithin(start, end) },
    ] }
}

export function obligationsDueInWeek(now: Date, timeZone: string): Prisma.ObligationWhereInput {
    const { start, end } = sevenDays(now, timeZone)
    return { OR: [
        { status: { in: OPEN_WORK }, ...countingWithin(now, end) },
        { status: "PENDING_CONFIRMATION", ...countingWithin(start, end) },
    ] }
}

/** The filter's condition: due in the week, with what's overdue where that's asked for. */
export function dueWeekTasks(status: typeof DUE_WEEK | typeof DUE_WEEK_OR_LATE, now: Date, timeZone: string): Prisma.TaskWhereInput {
    const week = tasksDueInWeek(now, timeZone)
    return status === DUE_WEEK ? week : { OR: [overdueWork(now), week] }
}

export function dueWeekObligations(status: typeof DUE_WEEK | typeof DUE_WEEK_OR_LATE, now: Date, timeZone: string): Prisma.ObligationWhereInput {
    const week = obligationsDueInWeek(now, timeZone)
    return status === DUE_WEEK ? week : { OR: [overdueWork(now), week] }
}
