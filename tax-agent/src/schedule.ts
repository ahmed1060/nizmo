import type { Logger } from "../../agent/src/sync"
import type { Outcome } from "./run"

/** The daily run: 8:00 by this computer's clock (TAX_SERVER_PLAN.md §2), an hour after the office's own program (./other). */

export const RUN_HOUR = 8
/** One the connection stopped goes on after this long, so many times in a day. */
const AGAIN_MS = 30 * 60_000
const MOST_TRIES = 5
const LOOK_MS = 60_000

const two = (n: number) => String(n).padStart(2, "0")
/** The day by this computer's clock. */
export const localDay = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
/** The day a run now counts for; none before 8:00, so one by hand at dawn doesn't take the morning's place. */
export const runDay = (at: Date): string | null => (at.getHours() >= RUN_HOUR ? localDay(at) : null)
export const isDue = (at: Date, lastRunDay: string | null): boolean => runDay(at) !== null && runDay(at) !== lastRunDay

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
 * or once the computer is on. Never twice in a day, unless the first didn't
 * reach its end.
 */
export async function daily({ run, lastRunDay, signal, log, now = () => new Date(), wait = sleep }: {
    run: (first: boolean) => Promise<Outcome>; lastRunDay: () => string | null; signal: AbortSignal; log: Logger
    now?: () => Date; wait?: (ms: number, signal: AbortSignal) => Promise<void>
}): Promise<void> {
    let day = "", tries = 0, notBefore = 0, said = ""
    while (!signal.aborted) {
        const at = now()
        const today = localDay(at)
        if (day !== today) { day = today; tries = 0; notBefore = 0 }
        if (isDue(at, lastRunDay()) && tries < MOST_TRIES && +at >= notBefore) {
            let outcome: Outcome
            try {
                outcome = await run(tries === 0)
            } catch (e) {
                log.error(`The run stopped: ${(e as Error).message}`)
                outcome = "later"
            }
            if (outcome === "empty") {
                // Clients may be added at any time: looked for again, and said once a day.
                if (said !== today) log.warn("There are no clients on this computer yet: nizmo-tax-agent.exe clients import FILE")
                said = today
            } else {
                tries = outcome === "later" ? tries + 1 : MOST_TRIES
                notBefore = +now() + AGAIN_MS
                if (outcome === "later" && !signal.aborted) log.info(tries < MOST_TRIES ? "It goes on in half an hour." : "It's tried again tomorrow.")
            }
        }
        await wait(LOOK_MS, signal)
    }
}
