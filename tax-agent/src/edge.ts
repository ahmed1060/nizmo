import { createRequire } from "node:module"
import type { Browser, chromium } from "playwright-core"

/** Whether this is the packaged program, rather than its script run with node. */
export const packaged = () => process.execPath.toLowerCase().endsWith("nizmo-tax-agent.exe")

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
        throw new Error(`Microsoft Edge couldn't be opened on this computer: ${(e as Error).message.split("\n")[0]}`)
    }
}
