import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Logger } from "../../agent/src/sync"
import { PYTHON, runsAs } from "./processes"
import type { RunningFile } from "./running"

/**
 * The office's own program on the same server, SadekSapExtractor. It signs in
 * to the same accounts, from 7:00, or a few minutes after its person signs in
 * to Windows. The owner's rule (§7.79): the two never read the portal at the
 * same time. This one looks before every client and waits while that one
 * runs, and says when it reads itself (./running), so that one can wait too.
 */
export type Other = {
    /** Where it is on this computer, or null where it isn't. */
    folder(): string | null
    running(): boolean
}

/** Where its installer puts it: C:, or another disk it's given. */
export const FOLDERS = ["C", "D", "E", "F"].map(disk => `${disk}:\\SadekSapExtractor`)
const LOOK_MS = 60_000
/** Between saying this one reads and looking again: each says so first and looks after, so two that start together are both seen. */
const SEEN_MS = 2_000
type Wait = (ms: number, signal: AbortSignal) => Promise<void>

/** It keeps data\running.json, with its process's number, for as long as it runs. */
export function otherProgram(folders = FOLDERS, isAlive = runsAs(PYTHON)): Other {
    const runsIn = (folder: string): boolean => {
        let text: string
        try {
            text = readFileSync(join(folder, "data", "running.json"), "utf8")
        } catch (e) {
            // There, and closed to this account: it's there only while that program runs.
            return !["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")
        }
        try {
            const pid = (JSON.parse(text) as { pid?: unknown } | null)?.pid
            return typeof pid === "number" && Number.isInteger(pid) && pid > 0 && isAlive(pid)
        } catch {
            return false
        }
    }
    return { folder: () => folders.find(folder => existsSync(folder)) ?? null, running: () => folders.some(runsIn) }
}

/** Where no other program uses the portal: nothing to look for. */
export const NO_OTHER: Other = { folder: () => null, running: () => false }
/** By the answer given at install (main.ts): none, the folder given, or, until it's answered, where its installer puts it. */
export const otherOf = (shared: string | false | null): Other => (shared === false ? NO_OTHER : otherProgram(shared === null ? FOLDERS : [shared]))

/** What reads the portal now, to be said, or null: the other program, or this one's own, the service or a client tried by hand. One file says it for both of those, so they take turns too. */
export function readingNow(other: Other, file: RunningFile): string | null {
    if (other.running()) return `${other.folder() ?? "The other program"} is running`
    return !file.held && file.others() ? "The tax agent is already reading the portal, by itself or in another window" : null
}
/** Says this one reads, then looks again: false where another began with it, and nothing is said any more. */
export async function begins(other: Other, file: RunningFile, now: () => Date, wait: Wait, signal: AbortSignal): Promise<boolean> {
    file.put(now())
    await wait(SEEN_MS, signal)
    if (!other.running() && !file.others()) return true
    file.clear()
    return false
}

/** The portal, this program's or the other's: `take` before each client, `leave` once they're read. */
export type Turn = { take(): Promise<void>; leave(): void }
export const ALONE: Turn = { take: async () => {}, leave: () => {} }

export function turnWith({ other, file, signal, log, now, wait, onWait }: {
    other: Other; file: RunningFile; signal: AbortSignal; log: Logger
    now: () => Date; wait: Wait
    /** Before it waits: closes the browser. */
    onWait: () => Promise<void>
}): Turn {
    // Still kept apart by looking before every client.
    const unsaid = (e: unknown) => log.warn(`The file that tells the other program the tax agent is running couldn't be changed: ${(e as Error).message}`)
    const leave = () => { try { file.clear() } catch (e) { unsaid(e) } }
    return {
        leave,
        async take() {
            for (let waited = false; !signal.aborted;) {
                const reading = readingNow(other, file)
                if (reading) {
                    if (!waited) {
                        waited = true
                        log.info(`${reading}: the tax agent waits until it's done.`)
                        await onWait()
                        leave()
                    }
                    // It may be waiting for this one, if the file couldn't be cleared just then.
                    file.tidy()
                    await wait(LOOK_MS, signal)
                    continue
                }
                if (waited) log.info("It's done: the tax agent goes on.")
                waited = false
                if (file.held) return
                try {
                    if (await begins(other, file, now, wait, signal)) return
                } catch (e) {
                    unsaid(e)
                    if (!other.running()) return
                }
            }
        },
    }
}
