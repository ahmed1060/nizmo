// Proves the package on a real Windows, as an office would use it: the Excel
// file, pairing, probe and check, then the same from the Windows service.
// Reads made-up clients from a stand-in for the tax portal, and sends them to
// a stand-in for Nizmo, both here. Run by the Tax agent workflow, as an
// administrator, after its Package step:
//
//   node scripts/prove.mjs package
import { build } from "esbuild"
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const folder = resolve(process.argv[2])
const site = join(here, "..", "..")
const standIns = join(here, "..", "dist", "stand-ins.mjs")
await build({
    stdin: { contents: `export * from "./fake-portal"; export * from "./fake-nizmo"; export { SERVICE_SID } from "../src/protect"`, resolveDir: join(here, "..", "test"), loader: "ts" },
    bundle: true, platform: "node", format: "esm", outfile: standIns, alias: { "@": site }, logLevel: "error",
})
const { fakePortal, fakeNizmo, DELTA, SERVICE_SID } = await import(pathToFileURL(standIns).href)
const ExcelJS = createRequire(join(site, "package.json"))("exceljs")

const portal = await fakePortal([DELTA])
const nizmo = await fakeNizmo()
const service = join(folder, "nizmo-tax-agent-service.exe"), xml = join(folder, "nizmo-tax-agent-service.xml")
const env = { ...process.env, NIZMO_TAX_PORTAL_TEST: JSON.stringify(portal.at) }

const ok = (what, right, seen = "") => {
    if (!right) throw new Error(`FAILED: ${what}\n${seen}`)
    console.log(`ok: ${what}`)
}
// Not execFileSync: the stand-ins answer from this same program.
const run = (...args) => new Promise(done => {
    let said = ""
    const child = spawn(join(folder, "nizmo-tax-agent.exe"), args, { env })
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { said += chunk })
    child.on("close", code => { console.log(`> ${args.join(" ")}\n${said}`); done({ code, said }) })
})
// Windows' own PowerShell, asked something: without the module folders of the
// newer one the workflow runs in, whose modules it can't load.
const ask = script => execFileSync("powershell", ["-NoProfile", "-Command", script], {
    encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath")),
}).trim()
const log = () => { try { return readFileSync(join(folder, "logs", "agent.log"), "utf8") } catch { return "" } }
const state = join(folder, "data", "state.json"), clients = join(folder, "data", "clients.json")
const original = readFileSync(xml, "utf8")
let installed = false
// The office's own program on the same server, stood in for: a Python that
// says it's running, in its file, as that one does.
const other = "C:\\SadekSapExtractor", otherFile = join(other, "data", "running.json")
if (existsSync(other)) throw new Error(`${other} is on this computer already: run this on one without it.`)
let python = null
try {
    const book = new ExcelJS.Workbook()
    book.addWorksheet("Clients").addRow([DELTA.taxNumber, DELTA.username, DELTA.password])
    const excel = join(here, "..", "dist", "clients.xlsx")
    writeFileSync(excel, Buffer.from(await book.xlsx.writeBuffer()))

    ok("the Excel file is added", (await run("clients", "import", excel)).code === 0)
    ok("the login isn't in its file", ![DELTA.username, DELTA.password].some(secret => readFileSync(clients, "utf8").includes(secret)))
    const allowed = file => [...new Set(ask(`(Get-Acl '${file}').Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }`).split(/\s+/))].sort().join()
    const only = ["S-1-5-18", "S-1-5-32-544", SERVICE_SID].sort().join()
    ok("only administrators and the service may open it", allowed(clients) === only, allowed(clients))
    ok("it pairs", (await run("enrol", nizmo.url, "K7QD-2MXP")).code === 0)
    const probe = await run("probe", DELTA.taxNumber)
    ok("Microsoft Edge reads a client, hidden", probe.code === 0 && probe.said.includes("2 claims"), probe.said)
    const check = await run("check")
    ok("check sends it", check.code === 0 && check.said.includes("Run: 1 sent, 0 not finished") && nizmo.runs.length === 1, check.said)

    // The service: due now, as the day's run hasn't been.
    writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), lastRunDay: null }))
    if (new Date().getHours() < 8) throw new Error("Set this computer's time zone to one where it's past 8:00 first.")
    writeFileSync(xml, original.replace("<startmode>", `<env name="NIZMO_TAX_PORTAL_TEST" value="${env.NIZMO_TAX_PORTAL_TEST.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"/>\n  <startmode>`))
    execFileSync(service, ["install"], { stdio: "inherit" })
    installed = true
    mkdirSync(join(other, "data"), { recursive: true })
    python = spawn("python", ["-c", `import json, os, time; open(${JSON.stringify(otherFile)}, "w").write(json.dumps({"pid": os.getpid()})); time.sleep(900)`], { stdio: "inherit" })
    for (const until = Date.now() + 30_000; !existsSync(otherFile) && Date.now() < until;) await new Promise(go => setTimeout(go, 200))
    execFileSync(service, ["start"], { stdio: "inherit" })
    const account = ask("(Get-CimInstance Win32_Service -Filter \"Name='NizmoTaxAgent'\").StartName")
    ok("the service has an account of its own", account === "NT SERVICE\\NizmoTaxAgent", account)
    const waits = "is running: the tax agent waits until it's done."
    for (const until = Date.now() + 60_000; !log().includes(waits) && Date.now() < until;) await new Promise(go => setTimeout(go, 500))
    ok("the service sees the office's other program running, and waits", log().includes(waits), log())
    // Past its next look, a minute later.
    await new Promise(go => setTimeout(go, 70_000))
    ok("it's still waiting, and has sent nothing", nizmo.runs.length === 1 && nizmo.sent.length === 1, log())
    // Stopped part way, as by a power cut: its file is left behind.
    const ended = new Promise(done => python.once("exit", done))
    python.kill()
    await ended
    ok("its file is left behind", existsSync(otherFile))
    for (const until = Date.now() + 180_000; nizmo.runs.length < 2 && Date.now() < until;) await new Promise(go => setTimeout(go, 500))
    ok("once it's gone, the Windows service reads and sends it too", nizmo.runs.length === 2 && nizmo.sent.length === 2 && nizmo.runs[1].failed.length === 0, log())
    ok("only they may open the log", allowed(join(folder, "logs", "agent.log")) === only, allowed(join(folder, "logs", "agent.log")))
    await new Promise(go => setTimeout(go, 1_000))
    ok("the day is kept, so it isn't run twice", JSON.parse(readFileSync(state, "utf8")).lastRunDay !== null)
    ok("pairing is refused while it runs", (await run("enrol", nizmo.url, "K7QD-2MXP")).code === 3)
    execFileSync(service, ["stop"], { stdio: "inherit" })
    ok("it lets go when it's stopped", !existsSync(join(folder, "data", "agent.lock")) || (await run("enrol", nizmo.url, "WRONG")).code === 1)
    ok("nothing on the portal was changed", portal.changes.length === 0, portal.changes.join())
    const left = [log(), nizmo.everything()].join()
    ok("no username or password is in the log, or was sent", ![DELTA.username, DELTA.password].some(secret => left.includes(secret)))
} catch (e) {
    console.log(log())
    throw e
} finally {
    if (installed) {
        try { execFileSync(service, ["stop"], { stdio: "ignore" }) } catch { /* stopped already */ }
        execFileSync(service, ["uninstall"], { stdio: "inherit" })
    }
    python?.kill()
    rmSync(other, { recursive: true, force: true })
    writeFileSync(xml, original)
    await Promise.all([portal.close(), nizmo.close()])
}
console.log("The package works on this Windows.")
