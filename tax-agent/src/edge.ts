import { createRequire } from "node:module"
import type { Browser, chromium } from "playwright-core"

/** Whether this is the packaged program, rather than its script run with node. */
export const packaged = () => process.execPath.toLowerCase().endsWith("nizmo-tax-agent.exe")

/** The first line of what the driver said, and the number Edge itself closed with, which is further down. */
export function whyClosed(said: string): string {
    const code = /process did exit: exitCode=(\d+)/.exec(said)?.[1]
    return said.split("\n")[0] + (code ? ` (Edge closed with ${code})` : "")
}

/**
 * Opens the Microsoft Edge already on Windows, hidden. What drives it comes
 * in a folder beside the program, node_modules, as it reads files of its own
 * that can't be put inside one.
 */
export async function openEdge(): Promise<Browser> {
    let driver: { chromium: typeof chromium }
    try {
        driver = createRequire(packaged() ? process.execPath : process.argv[1])("playwright-core")
    } catch {
        throw new Error("The node_modules folder that comes with the program is missing. Unzip the whole package again.")
    }
    try {
        return await driver.chromium.launch({ channel: "msedge", headless: true, chromiumSandbox: true })
    } catch (e) {
        throw new Error(`Microsoft Edge couldn't be opened on this computer: ${whyClosed((e as Error).message)}`)
    }
}
