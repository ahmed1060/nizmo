// Temporary: how Microsoft Edge opens from a Windows service, by account.
import { appendFileSync } from "node:fs"
import { createRequire } from "node:module"
import { userInfo } from "node:os"
const out = process.argv[2]
const say = line => appendFileSync(out, line + "\n")
const { chromium } = createRequire("C:\\why\\x.js")("playwright-core")
try { say(`user ${userInfo().username} home ${userInfo().homedir}`) } catch (e) { say(`userInfo: ${e.message}`) }
for (const n of ["USERPROFILE", "LOCALAPPDATA", "TEMP", "SystemRoot", "ProgramFiles(x86)"]) say(`${n}=${process.env[n]}`)
const tries = [
    ["sandbox", { chromiumSandbox: true }],
    ["no sandbox", { chromiumSandbox: false }],
    ["sandbox, no gpu process", { chromiumSandbox: true, args: ["--disable-gpu", "--in-process-gpu"] }],
    ["sandbox, logged", { chromiumSandbox: true, args: ["--enable-logging=stderr", "--v=1"] }],
]
for (const [name, options] of tries) {
    const from = Date.now()
    let browser
    try {
        browser = await chromium.launch({ channel: "msedge", headless: true, timeout: 40_000, ...options })
        const page = await browser.newPage()
        await page.goto("data:text/html,<title>read</title>", { timeout: 15_000 })
        say(`== ${name}: OPENED, title "${await page.title()}", ${browser.version()}, ${Date.now() - from} ms`)
    } catch (e) {
        say(`== ${name}: FAILED after ${Date.now() - from} ms\n${String(e.message).slice(0, 9000)}`)
    } finally { await browser?.close().catch(() => {}) }
}
say("DONE")
