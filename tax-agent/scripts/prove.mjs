// Proves the package on a real Windows, as an office would use it: the Excel
// file, pairing, probe and check, one cut off in the middle, then the same
// from the Windows service, beside another program that uses the portal.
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
    stdin: { contents: `export * from "./fake-portal"; export * from "./fake-nizmo"; export { SERVICE_SID } from "../src/protect"; export { RUNNING_FOLDER } from "../src/running"`, resolveDir: join(here, "..", "test"), loader: "ts" },
    bundle: true, platform: "node", format: "esm", outfile: standIns, alias: { "@": site }, logLevel: "error",
})
const { fakePortal, fakeNizmo, DELTA, SERVICE_SID, RUNNING_FOLDER } = await import(pathToFileURL(standIns).href)
const ExcelJS = createRequire(join(site, "package.json"))("exceljs")

const NOUR = { ...DELTA, username: "nour", password: "Right-9", taxNumber: "100200417", name: "نور" }
const portal = await fakePortal([DELTA, NOUR])
const nizmo = await fakeNizmo()
const service = join(folder, "nizmo-tax-agent-service.exe"), xml = join(folder, "nizmo-tax-agent-service.xml")
const env = { ...process.env, NIZMO_TAX_PORTAL_TEST: JSON.stringify(portal.at) }

const ok = (what, right, seen = "") => {
    if (!right) throw new Error(`FAILED: ${what}\n${seen}`)
    console.log(`ok: ${what}`)
}
// Not execFileSync: the stand-ins answer from this same program.
const run = (...args) => start(...args).done
const start = (...args) => {
    let said = ""
    const child = spawn(join(folder, "nizmo-tax-agent.exe"), args, { env })
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { said += chunk })
    const done = new Promise(ended => child.on("close", code => { console.log(`> ${args.join(" ")}\n${said}`); ended({ code, said }) }))
    return { child, done }
}
const until = async (there, ms) => { for (const end = Date.now() + ms; !there() && Date.now() < end;) await new Promise(go => setTimeout(go, 50)) }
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
for (const there of [other, RUNNING_FOLDER]) if (existsSync(there)) throw new Error(`${there} is on this computer already: run this on one without it.`)
// What says this program is reading, for the other one to wait for.
const ours = join(RUNNING_FOLDER, "running.json")
const oursNow = () => { try { return JSON.parse(readFileSync(ours, "utf8")) } catch { return null } }
let python = null
try {
    const book = new ExcelJS.Workbook()
    book.addWorksheet("Clients").addRows([DELTA, NOUR].map(client => [client.taxNumber, client.username, client.password]))
    const excel = join(here, "..", "dist", "clients.xlsx")
    writeFileSync(excel, Buffer.from(await book.xlsx.writeBuffer()))

    ok("the Excel file is added", (await run("clients", "import", excel)).code === 0)
    ok("the login isn't in its file", ![DELTA.username, DELTA.password].some(secret => readFileSync(clients, "utf8").includes(secret)))
    const allowed = file => [...new Set(ask(`(Get-Acl '${file}').Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }`).split(/\s+/))].sort().join()
    const only = ["S-1-5-18", "S-1-5-32-544", SERVICE_SID].sort().join()
    ok("only administrators and the service may open it", allowed(clients) === only, allowed(clients))
    mkdirSync(join(other, "agent"), { recursive: true })
    mkdirSync(join(other, "data"))
    const answered = await run("setup", "shared")
    ok("the install's question finds the office's other program", answered.code === 0 && answered.said.includes(other) && JSON.parse(readFileSync(state, "utf8")).shared === other, answered.said)
    ok("anyone signed in may read where it says it's running, and nobody else change it", allowed(RUNNING_FOLDER) === [...only.split(","), "S-1-5-11"].sort().join()
        && ask(`((Get-Acl '${RUNNING_FOLDER}').Access | Where-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-11' }).FileSystemRights`) === "ReadAndExecute, Synchronize", ask(`(Get-Acl '${RUNNING_FOLDER}').Sddl`))
    ok("it pairs", (await run("enrol", nizmo.url, "K7QD-2MXP")).code === 0)
    const probe = await run("probe", DELTA.taxNumber)
    ok("Microsoft Edge reads a client, hidden", probe.code === 0 && probe.said.includes("2 claims"), probe.said)
    ok("nothing says it's running once it's done", !existsSync(ours))

    // Cut off as by a power cut, while it reads the second client.
    const kept = join(folder, "data", "run", `${DELTA.taxNumber}.json`)
    const cut = start("check")
    await until(() => existsSync(kept), 120_000)
    ok("a client is kept here as soon as it's read, and nothing is sent yet", existsSync(kept) && nizmo.sent.length === 0)
    const reading = oursNow()
    cut.child.kill()
    await cut.done
    ok("it said it was reading, with its own process", reading?.pid === cut.child.pid && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(reading.startedAt), JSON.stringify(reading))
    ok("only administrators and the service may open what's kept", allowed(kept) === only, allowed(kept))
    const signIns = portal.signIns()
    const check = await run("check")
    ok("check goes on from that client, and sends both together", check.code === 0 && check.said.includes("Going on with the run that was stopped.") && check.said.includes("Run: 2 sent, 0 not finished") && nizmo.runs.length === 1 && nizmo.sent.length === 2, check.said)
    ok("the client before it wasn't read again", portal.signIns() === signIns + 1, `${signIns}, then ${portal.signIns()}`)
    ok("nothing of it is left here", !existsSync(kept) && !existsSync(ours))

    // The service: due now, as the day's run hasn't been.
    writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), lastRunDay: null }))
    if (new Date().getHours() < 8) throw new Error("Set this computer's time zone to one where it's past 8:00 first.")
    writeFileSync(xml, original.replace("<startmode>", `<env name="NIZMO_TAX_PORTAL_TEST" value="${env.NIZMO_TAX_PORTAL_TEST.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"/>\n  <startmode>`))
    execFileSync(service, ["install"], { stdio: "inherit" })
    installed = true
    python = spawn("python", ["-c", `import json, os, time; open(${JSON.stringify(otherFile)}, "w").write(json.dumps({"pid": os.getpid()})); time.sleep(900)`], { stdio: "inherit" })
    await until(() => existsSync(otherFile), 30_000)
    // What a power cut leaves, its process's number another program's by now.
    writeFileSync(join(folder, "data", "agent.lock"), String(python.pid))
    writeFileSync(ours, JSON.stringify({ pid: python.pid, startedAt: "2026-12-28T08:00:00+02:00" }))
    execFileSync(service, ["start"], { stdio: "inherit" })
    const account = ask("(Get-CimInstance Win32_Service -Filter \"Name='NizmoTaxAgent'\").StartName")
    ok("the service has an account of its own", account === "NT SERVICE\\NizmoTaxAgent", account)
    const waits = "is running: the tax agent waits until it's done."
    await until(() => log().includes(waits), 60_000)
    ok("files a power cut left don't stop it, though another program has the number now", log().includes(waits) && !existsSync(ours), log())
    ok("the service sees the office's other program running, and waits", log().includes(waits), log())
    // Past its next look, a minute later.
    await new Promise(go => setTimeout(go, 70_000))
    ok("it's still waiting, and has sent nothing", nizmo.runs.length === 1 && nizmo.sent.length === 2, log())
    ok("it doesn't say it's reading while it waits", !existsSync(ours))
    // Stopped part way, as by a power cut: its file is left behind.
    const ended = new Promise(done => python.once("exit", done))
    python.kill()
    await ended
    ok("its file is left behind", existsSync(otherFile))
    await until(() => oursNow() !== null, 120_000)
    const says = oursNow(), named = says && execFileSync("tasklist", ["/FI", `PID eq ${says.pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" })
    ok("the service says it's reading, as the program name agreed", !!named && named.startsWith(`"nizmo-tax-agent.exe","${says.pid}"`), String(named))
    await until(() => nizmo.runs.length >= 2, 180_000)
    ok("once it's gone, the Windows service reads and sends it too", nizmo.runs.length === 2 && nizmo.sent.length === 4 && nizmo.runs[1].failed.length === 0, log())
    ok("and stops saying so", !existsSync(ours))
    ok("only they may open the log", allowed(join(folder, "logs", "agent.log")) === only, allowed(join(folder, "logs", "agent.log")))
    await new Promise(go => setTimeout(go, 1_000))
    ok("the day is kept, so it isn't run twice", JSON.parse(readFileSync(state, "utf8")).lastRunDay !== null)
    ok("pairing is refused while it runs", (await run("enrol", nizmo.url, "K7QD-2MXP")).code === 3)
    execFileSync(service, ["stop"], { stdio: "inherit" })
    ok("it lets go when it's stopped", !existsSync(join(folder, "data", "agent.lock")) || (await run("enrol", nizmo.url, "WRONG")).code === 1)
    ok("nothing on the portal was changed", portal.changes.length === 0, portal.changes.join())
    const left = [log(), nizmo.everything()].join()
    ok("no username or password is in the log, or was sent", ![DELTA.username, DELTA.password, NOUR.username, NOUR.password].some(secret => left.includes(secret)))
} catch (e) {
    console.log(log())
    throw e
} finally {
    if (installed) {
        try { execFileSync(service, ["stop"], { stdio: "ignore" }) } catch { /* stopped already */ }
        execFileSync(service, ["uninstall"], { stdio: "inherit" })
    }
    python?.kill()
    for (const made of [other, RUNNING_FOLDER]) rmSync(made, { recursive: true, force: true })
    writeFileSync(xml, original)
    await Promise.all([portal.close(), nizmo.close()])
}
console.log("The package works on this Windows.")
