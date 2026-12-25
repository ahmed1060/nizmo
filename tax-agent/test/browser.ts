import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import type { Browser, chromium } from "playwright-core"

/** A test's limit where a real browser is opened: Edge's first page on a fresh Windows takes several seconds. */
export const BROWSER_TEST_MS = 60_000
/** How long the portal's parts are waited for, in those tests: enough for that Windows, and short here, where some wait it out. */
export const PORTAL_WAIT_MS = process.platform === "win32" ? 10_000 : 3_000

/**
 * A real browser for the tests that need one: Edge on Windows, or a Chromium
 * that's here. Null where neither is, or where the agent's own packages
 * aren't installed, as in the website's checks: the Tax agent workflow is
 * where those tests always run.
 */
export async function testBrowser(): Promise<Browser | null> {
    let driver: { chromium: typeof chromium }
    try {
        driver = createRequire(`${process.cwd()}/tax-agent/package.json`)("playwright-core")
    } catch {
        return null
    }
    if (process.platform === "win32") return driver.chromium.launch({ channel: "msedge", headless: true })
    const path = process.env.TAX_AGENT_CHROMIUM ?? "/opt/pw-browsers/chromium"
    return existsSync(path) ? driver.chromium.launch({ executablePath: path, headless: true }) : null
}
