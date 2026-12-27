import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Logger } from "../../agent/src/sync"
import { system } from "./protect"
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

/** Whether tasklist's answer is that program's: the number may be another's by now. */
export const processLine = (listed: string, pid: number) => new RegExp(`^"python[^"]*","${pid}",`, "im").test(listed)

function alive(pid: number): boolean {
    const ran = spawnSync(system("tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 30_000 })
    if (ran.status === 0) return processLine(ran.stdout, pid)
    // Windows didn't say whose it is: whether there's one at all.
    try {
        process.kill(pid, 0)
        return true
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === "EPERM"
    }
}

/** It keeps data\running.json, with its process's number, for as long as it runs. */
export function otherProgram(folders = FOLDERS, isAlive = alive): Other {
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

/** The portal, this program's or the other's: `take` before each client, `leave` once they're read. */
export type Turn = { take(): Promise<void>; leave(): void }
export const ALONE: Turn = { take: async () => {}, leave: () => {} }

export function turnWith({ other, file, signal, log, now, wait, onWait }: {
    other: Other; file: RunningFile; signal: AbortSignal; log: Logger
    now: () => Date; wait: (ms: number, signal: AbortSignal) => Promise<void>
    /** Before it waits: closes the browser. */
    onWait: () => Promise<void>
}): Turn {
    const said = (act: () => void) => {
        // Still kept apart by looking before every client.
        try { act() } catch (e) { log.warn(`The file that tells the other program the tax agent is running couldn't be changed: ${(e as Error).message}`) }
    }
    const leave = () => said(() => file.clear())
    return {
        leave,
        async take() {
            for (let waited = false; !signal.aborted;) {
                if (other.running()) {
                    if (!waited) {
                        waited = true
                        log.info(`${other.folder() ?? "The other program"} is running: the tax agent waits until it's done.`)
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
                said(() => file.put(now()))
                await wait(SEEN_MS, signal)
                if (!other.running()) return
                leave()
            }
        },
    }
}
