import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Logger } from "../../agent/src/sync"
import { system } from "./protect"

/**
 * The office's own program on the same server, SadekSapExtractor. It signs in
 * to the same accounts, from 7:00, or a few minutes after its person
 * signs in to Windows. The owner's rule (§7.79): the agent doesn't read the
 * portal while it runs, and waits until it's done. That program isn't changed
 * and doesn't know of this one, so the agent looks before every client.
 */
export type Other = {
    /** Where it is on this computer, or null where it isn't. */
    folder(): string | null
    running(): boolean
}

/** Where its installer puts it: C:, or another disk it's given. */
const FOLDERS = ["C", "D", "E", "F"].map(disk => `${disk}:\\SadekSapExtractor`)
/** How long it's given to start: the agent may start with the computer, and it 3 minutes after its person signs in. */
export const SETTLE_MS = 5 * 60_000
const LOOK_MS = 60_000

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

/** Waits until it isn't running, having given it `settle` to start; whether it was. */
export async function untilFree({ other, settle, signal, log, now, wait, onWait }: {
    other: Other; settle: number; signal: AbortSignal; log: Logger
    now: () => Date; wait: (ms: number, signal: AbortSignal) => Promise<void>; onWait: () => Promise<void>
}): Promise<boolean> {
    const from = +now()
    let waited = false
    while (!signal.aborted) {
        if (other.running()) {
            if (!waited) {
                waited = true
                log.info(`${other.folder() ?? "The other program"} is running: the tax agent waits until it's done.`)
                await onWait()
            }
        } else if (waited || +now() - from >= settle || !other.folder()) {
            if (waited) log.info("It's done: the tax agent goes on.")
            return waited
        }
        await wait(LOOK_MS, signal)
    }
    return waited
}
