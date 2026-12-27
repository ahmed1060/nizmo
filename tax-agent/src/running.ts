import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { patiently } from "./files"

/**
 * Says to the office's other program that this one is reading the portal, so
 * it can wait (§7.79). That program looks here before it starts, and checks
 * that the process is there and is nizmo-tax-agent.exe. The path, the two
 * fields and the program's name are agreed with it: none changes on one side
 * alone.
 *
 * The file is there only while the agent reads. The service lives on all day,
 * so one left behind would keep the other waiting: clearing it is tried again
 * until it's gone.
 */
export const RUNNING_FOLDER = "C:\\ProgramData\\NizmoTaxAgent"

const two = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, "0")
/** This computer's time with its difference from UTC: 2026-12-28T08:00:00+02:00. */
export function stamp(at: Date): string {
    const ahead = -at.getTimezoneOffset()
    return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}${ahead < 0 ? "-" : "+"}${two(ahead / 60)}:${two(ahead % 60)}`
}

function alive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === "EPERM"
    }
}

export class RunningFile {
    private readonly path: string
    held = false
    constructor(private readonly folder = RUNNING_FOLDER, private readonly pid = process.pid, private readonly isAlive = alive) {
        this.path = join(folder, "running.json")
    }

    private owner(): number | null {
        try {
            const { pid } = JSON.parse(readFileSync(this.path, "utf8")) as { pid?: unknown }
            return typeof pid === "number" ? pid : null
        } catch { return null }
    }
    /** Another of this program's own is reading: the service, while a client is tried by hand. */
    others(): boolean {
        const pid = this.owner()
        return pid !== null && pid !== this.pid && this.isAlive(pid)
    }

    put(now: Date): void {
        this.held = true
        mkdirSync(this.folder, { recursive: true })
        // Written beside it and moved into place, so it's never read half written.
        writeFileSync(`${this.path}.tmp`, JSON.stringify({ pid: this.pid, startedAt: stamp(now) }))
        patiently(() => renameSync(`${this.path}.tmp`, this.path))
    }
    clear(): void {
        this.held = false
        if (this.owner() === this.pid) patiently(() => unlinkSync(this.path))
    }
    /** Clears what a crash left, or what couldn't be cleared at the time. */
    tidy(): void {
        if (this.held) return
        const pid = this.owner()
        if (pid !== null && (pid === this.pid || !this.isAlive(pid))) try { unlinkSync(this.path) } catch { /* the next look */ }
    }
}
