import { offsetMsIn } from "@/lib/time"
import { deviceRule, type DeviceKind } from "@/lib/device-notice"

/**
 * When a notice goes to somebody's devices (LATER_CHANGES_PLAN.md §7.76):
 * outside their quiet hours, and the first of a kind at once, with the ones
 * after it in the same hour held to go together. Pure: what is waiting and
 * what went before is asked of the database by whoever sends.
 */

const MINUTE = 60_000
const DAY_MINUTES = 24 * 60
/** After one of a kind goes, the next ones wait this long and go as one. */
export const TOGETHER_FOR_MS = 60 * MINUTE
/** Once due, how long it's still worth sending: past that it's in the bell alone, never hours late. */
export const GIVE_UP_AFTER_MS = 30 * MINUTE

/** What a person chose, or everybody's to start: nothing off, and quiet from 10 PM to 8 AM. */
export type DeviceChoices = {
    kindsOff: readonly string[]
    quietOn: boolean
    /** Minutes from midnight, in the company's time zone. */
    quietFrom: number
    quietTo: number
}
export const DEFAULT_CHOICES: DeviceChoices = { kindsOff: [], quietOn: true, quietFrom: 22 * 60, quietTo: 8 * 60 }

/** The minute of the day it is there. */
function minuteOfDay(at: Date, timeZone: string): number {
    const local = Math.floor((at.getTime() + offsetMsIn(at, timeZone)) / MINUTE)
    return ((local % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
}

export function isQuiet(at: Date, timeZone: string, choices: DeviceChoices): boolean {
    const { quietOn, quietFrom, quietTo } = choices
    if (!quietOn || quietFrom === quietTo) return false
    const minute = minuteOfDay(at, timeZone)
    // Over midnight, as 10 PM to 8 AM is, or within one day.
    return quietFrom < quietTo ? minute >= quietFrom && minute < quietTo : minute >= quietFrom || minute < quietTo
}

/** When the quiet hours `at` falls in are over. */
function quietEnds(at: Date, timeZone: string, choices: DeviceChoices): Date {
    const start = Math.floor(at.getTime() / MINUTE) * MINUTE
    const left = (choices.quietTo - minuteOfDay(at, timeZone) + DAY_MINUTES) % DAY_MINUTES
    const end = new Date(start + left * MINUTE)
    // The clocks may change in between, as Egypt's do at midnight: the hour
    // on the wall is the one they chose, so it's put right by the difference.
    const off = (choices.quietTo - minuteOfDay(end, timeZone) + DAY_MINUTES) % DAY_MINUTES
    let ends = new Date(end.getTime() + (off > DAY_MINUTES / 2 ? off - DAY_MINUTES : off) * MINUTE)
    // An hour the clocks skip never comes: they end as it's skipped instead.
    while (isQuiet(ends, timeZone, choices)) ends = new Date(ends.getTime() + MINUTE)
    return ends
}

export type WaitingNotice = { id: string; messageKey: string | null; createdAt: Date }
/** Notices that go as one notification. */
export type DeviceBatch<N extends WaitingNotice = WaitingNotice> = { kind: DeviceKind; notices: N[] }

/**
 * When a notice of a kind may go: after it's written, an hour after the last
 * of its kind, and out of quiet hours. One already too late when that last
 * one went keeps its own time, so a newer one never brings it back.
 */
function dueAt(createdAt: Date, last: Date | undefined, timeZone: string, choices: DeviceChoices): Date {
    const outOfQuiet = (at: Date) => (isQuiet(at, timeZone, choices) ? quietEnds(at, timeZone, choices) : at)
    const alone = outOfQuiet(createdAt)
    if (!last || last.getTime() - alone.getTime() > GIVE_UP_AFTER_MS) return alone
    return outOfQuiet(new Date(Math.max(createdAt.getTime(), last.getTime() + TOGETHER_FOR_MS)))
}

const inTime = (now: Date, due: Date) => now >= due && now.getTime() - due.getTime() <= GIVE_UP_AFTER_MS

/**
 * Whether one due then may go now. Due just before quiet hours and not gone
 * when they began, it waits for their end, as one written during them does.
 */
function mayGo(now: Date, due: Date, timeZone: string, choices: DeviceChoices): boolean {
    if (isQuiet(now, timeZone, choices)) return false
    if (inTime(now, due)) return true
    const lastTry = new Date(due.getTime() + GIVE_UP_AFTER_MS)
    return isQuiet(lastTry, timeZone, choices) && inTime(now, quietEnds(lastTry, timeZone, choices))
}

/**
 * One person's notices that go now, each batch one notification, oldest
 * first. What isn't returned is waiting, stays in the bell, was turned off,
 * or is too late. `last` is when each kind last went to them.
 */
export function batchesDue<N extends WaitingNotice>(
    waiting: readonly N[],
    { now, timeZone, choices, last }: { now: Date; timeZone: string; choices: DeviceChoices; last: ReadonlyMap<DeviceKind, Date> },
): DeviceBatch<N>[] {
    const batches: DeviceBatch<N>[] = []
    const together = new Map<DeviceKind, DeviceBatch<N>>()
    for (const notice of [...waiting].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
        const rule = deviceRule(notice.messageKey)
        if (!rule || choices.kindsOff.includes(rule.kind)) continue
        if (!(rule.atOnce ? inTime(now, notice.createdAt) : mayGo(now, dueAt(notice.createdAt, last.get(rule.kind), timeZone, choices), timeZone, choices))) continue
        const batch = rule.atOnce ? undefined : together.get(rule.kind)
        if (batch) {
            batch.notices.push(notice)
            continue
        }
        const made = { kind: rule.kind, notices: [notice] }
        batches.push(made)
        if (!rule.atOnce) together.set(rule.kind, made)
    }
    return batches
}
