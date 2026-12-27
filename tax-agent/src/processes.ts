import { spawnSync } from "node:child_process"
import { basename } from "node:path"
import { system } from "./protect"

/**
 * Whether a process a file names is still there, and still the same program:
 * after a power cut its number is soon another's, which would keep the agent
 * waiting for nobody.
 */

/** Whether tasklist's answer has this process, as this program. */
export const processLine = (listed: string, pid: number, program: string) => new RegExp(`^"${program}","${pid}",`, "im").test(listed)

export const PYTHON = "python[^\"]*"
/** This program's own name: nizmo-tax-agent.exe, or what runs the tests. */
const OWN = basename(process.execPath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export const runsAs = (program: string) => (pid: number): boolean => {
    const ran = spawnSync(system("tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 30_000 })
    if (ran.status === 0) return processLine(ran.stdout, pid, program)
    // Windows didn't say whose it is: whether there's one at all.
    try {
        process.kill(pid, 0)
        return true
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === "EPERM"
    }
}
export const oneOfOurs = runsAs(OWN)
