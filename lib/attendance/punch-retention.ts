import { addDays } from "./calendar"

/**
 * How long raw punches are kept (ATTENDANCE_PLAN.md §15): their own year and
 * the next, then those of locked days are deleted. The days worked out from
 * them stay, with their first in, last out and how many punches they had.
 *
 * Pure, and in dates ('YYYY-MM-DD') by the company's own calendar;
 * lib/services/attendance-punch-retention.service.ts deletes by these.
 */

/** The first day of the year before today's: from here on, every punch is kept. */
export function keptYearStart(today: string): string {
    return `${Number(today.slice(0, 4)) - 1}-01-01`
}

/**
 * The date punches are kept from: a little before the kept years, by what
 * working out their first payroll month again still reads. `januaryFrom` is
 * the first day of that month's period: 1 January, or a day in December where
 * the payroll closes before the month's end (LATER_CHANGES_PLAN.md §7.10).
 * That calendar month is read from its first day, since lateness is counted
 * through the month in order (§6.3), and from the evening before it, for a
 * night shift.
 */
export function punchesKeptFrom(januaryFrom: string): string {
    return addDays(`${januaryFrom.slice(0, 7)}-01`, -1)
}

/** Whether some of the punches a calendar month ('YYYY-MM') is worked out from may have been deleted. */
export function punchesMayBeGone(month: string, keptFrom: string): boolean {
    return addDays(`${month}-01`, -1) < keptFrom
}

/**
 * Whether a person's punch on this date may be deleted, by their days around
 * it: true for a locked day, false for an open one. A punch can belong to the
 * day before's night shift, or to one starting just after midnight, so an open
 * day beside it keeps it, as does having no locked day there at all: an
 * owner's punches count on no day. So does one of the three in a payroll month
 * still open (`paidOn`), with no day worked out there yet: punches brought in
 * long after wait for that month's approval to be read (Codex review on #667).
 */
export function punchMayGo(date: string, lockedOn: ReadonlyMap<string, boolean>, paidOn: (date: string) => boolean): boolean {
    const around = [-1, 0, 1].map(n => addDays(date, n))
    const locked = around.map(d => lockedOn.get(d))
    return around.every(paidOn) && locked.includes(true) && !locked.includes(false)
}
