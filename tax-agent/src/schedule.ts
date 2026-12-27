import type { Logger } from "../../agent/src/sync"
import type { Outcome } from "./run"

/** The daily run: 8:00 by this computer's clock (TAX_SERVER_PLAN.md §2). */

export const RUN_HOUR = 8
/** One the connection stopped goes on after this long, so many times in a day. */
const AGAIN_MS = 30 * 60_000
const MOST_TRIES = 5
const LOOK_MS = 60_000

const two = (n: number) => String(n).padStart(2, "0")
/** The day by this computer's clock. */
export const localDay = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
/** The day whose run this is the time of: from 8:00 to 8:00, so the small hours are still the day before's. */
export const turnOf = (at: Date): string => localDay(at.getHours() >= RUN_HOUR ? at : new Date(at.getFullYear(), at.getMonth(), at.getDate() - 1))
/** Today's hasn't been. None before 8:00, so a computer switched on at dawn waits for it. */
export const isDue = (at: Date, lastRunDay: string | null): boolean => at.getHours() >= RUN_HOUR && turnOf(at) !== lastRunDay

/** Waits, or stops waiting when the service is stopped. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise<void>(resolve => {
        const done = () => {
            clearTimeout(timer)
            signal.removeEventListener("abort", done)
            resolve()
        }
        const timer = setTimeout(done, ms)
        signal.addEventListener("abort", done, { once: true })
        if (signal.aborted) done()
    })
}

/**
 * Looks at the clock each minute, and runs when today's hasn't been: at 8:00,
 * or once the computer is on. Never twice in a day. One that didn't reach its
 * end goes on at any hour, so many times from one 8:00 to the next.
 */
export async function daily({ run, unfinished, lastRunDay, signal, log, now = () => new Date(), wait = sleep }: {
    run: () => Promise<Outcome>; unfinished: () => boolean; lastRunDay: () => string | null; signal: AbortSignal; log: Logger
    now?: () => Date; wait?: (ms: number, signal: AbortSignal) => Promise<void>
}): Promise<void> {
    let turn = "", tries = 0, notBefore = 0, said = ""
    while (!signal.aborted) {
        const at = now()
        if (turn !== turnOf(at)) { turn = turnOf(at); tries = 0; notBefore = 0 }
        if ((unfinished() || isDue(at, lastRunDay())) && tries < MOST_TRIES && +at >= notBefore) {
            let outcome: Outcome
            try {
                outcome = await run()
            } catch (e) {
                log.error(`The run stopped: ${(e as Error).message}`)
                outcome = "later"
            }
            if (outcome === "empty") {
                // Clients may be added at any time: looked for again, and said once a day.
                if (said !== turn) log.warn("There are no clients on this computer yet: nizmo-tax-agent.exe clients import FILE")
                said = turn
            } else if (outcome === "done") {
                // Today's may still be due, where this one was yesterday's.
                tries = 0
            } else {
                tries = outcome === "later" ? tries + 1 : MOST_TRIES
                notBefore = +now() + AGAIN_MS
                if (outcome === "later" && !signal.aborted) log.info(tries < MOST_TRIES ? "It goes on in half an hour." : "It goes on tomorrow.")
            }
        }
        await wait(LOOK_MS, signal)
    }
}
