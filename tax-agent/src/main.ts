import { createInterface } from "node:readline"
import { hostname } from "node:os"
import { join } from "node:path"
import { existsSync, readFileSync } from "node:fs"
import { connect } from "node:net"
import type { Browser } from "playwright-core"
import { LockedError, acquireLock } from "../../agent/src/lock"
import { fileLogger } from "../../agent/src/log"
import { readSecret } from "../../agent/src/prompt"
import type { Logger } from "../../agent/src/sync"
import { taxNumberKey } from "../../lib/tax-number"
import { ApiError, NizmoApi, serverOf } from "./api"
import { readClients } from "./clients"
import { openEdge, packaged } from "./edge"
import { ALONE, begins, FOLDERS, otherOf, otherProgram, readingNow, turnWith, type Other, type Turn } from "./other"
import { Portal, PORTAL, PortalProblem, type Addresses } from "./portal"
import { privateFolders, readableFolder, windowsProtector, type Protector } from "./protect"
import { runOnce, type Outcome, type Reader } from "./run"
import { oneOfOurs } from "./processes"
import { RUNNING_FOLDER, RunningFile } from "./running"
import { SavedRun } from "./saved"
import { daily, sleep, turnOf } from "./schedule"
import { loadState, saveState, type State } from "./state"
import { Vault } from "./vault"
import { TAX_AGENT_VERSION } from "./version"

/**
 * nizmo-tax-agent: Nizmo's program on the office's server. Every day at 8:00
 * it reads each client's tax position on the tax portal, and once all are read
 * sends them to Nizmo (TAX_SERVER_PLAN.md). Its files are beside the program,
 * or in NIZMO_TAX_AGENT_HOME, closed to all but administrators and the
 * service: data, with the logins, the token and what's read and not sent yet;
 * and logs\agent.log.
 */

export const HELP = `Nizmo tax agent ${TAX_AGENT_VERSION}

  nizmo-tax-agent.exe setup
      Asks whether another program on this computer, such as SadekSapExtractor, uses
      the tax portal too. If one does, each waits while the other runs. Without the
      question: setup alone, or setup shared [FOLDER]. Stop the service first.
  nizmo-tax-agent.exe enrol ADDRESS CODE
      Pairs this computer with your company: Nizmo's address, and the code from
      Company Settings, on the Client portal tab. Stop the service first.
  nizmo-tax-agent.exe clients import FILE
      Adds the clients' logins from an Excel file with three columns: tax number,
      username, password. They're encrypted here and never sent to Nizmo.
  nizmo-tax-agent.exe clients set TAX-NUMBER
      Adds one client's login, or changes it, asking for the username and password.
  nizmo-tax-agent.exe clients remove TAX-NUMBER
      Forgets a client's login.
  nizmo-tax-agent.exe clients list
      Shows the clients here, and the ones whose password the portal refused.
  nizmo-tax-agent.exe probe TAX-NUMBER [--show]
      Reads one client on the tax portal and shows what it found, with --show line
      by line. Sends nothing.
  nizmo-tax-agent.exe check
      Reads every client, then sends them all to Nizmo, now. One that was stopped goes
      on from the client it was on. Stop the service first.
  nizmo-tax-agent.exe run
      Does that every day at 8:00. This is what the Windows service runs.
`
/** Every command there is, for the setup steps to be checked against. */
export const COMMANDS = ["setup", "enrol", "clients import", "clients set", "clients remove", "clients list", "probe", "check", "run", "version", "help"] as const

/** What the program asks of the computer and the person at it; replaced in tests. */
export type Deps = {
    protector: Protector
    browser: () => Promise<Browser>
    secret: (prompt: string) => Promise<string>
    ask: (prompt: string) => Promise<string>
    now: () => Date
    out: (text: string) => void
    echo: boolean
    portal: { timeoutMs?: number; waitMs?: number }
    apiWaits?: number[]
    /** The other program, in place of the one its folder says. */
    other?: Other
    /** Where the other program sees this one run. */
    running: string
    online?: () => Promise<boolean>
    wait: (ms: number, signal: AbortSignal) => Promise<void>
    /** Reads the clients in place of Microsoft Edge. */
    reader?: Reader
    stop: AbortController
}

function ask(prompt: string): Promise<string> {
    const lines = createInterface({ input: process.stdin, output: process.stderr })
    return new Promise(resolve => {
        lines.once("close", () => resolve(""))
        lines.question(prompt, answer => { resolve(answer); lines.close() })
    })
}

const home = () => process.env.NIZMO_TAX_AGENT_HOME || (packaged() ? join(process.execPath, "..") : process.cwd())

/**
 * The tax portal; or, for the build's own check on Windows, a stand-in for it
 * on this same computer. Nowhere else: the logins are typed there.
 */
export function portalAddresses(test = process.env.NIZMO_TAX_PORTAL_TEST): Addresses {
    if (!test) return PORTAL
    const at = JSON.parse(test) as Addresses
    for (const address of [at.workspace, at.signIn, at.sapApp, at.odata]) {
        if (new URL(address).hostname !== "127.0.0.1") throw new Error("NIZMO_TAX_PORTAL_TEST is only for a stand-in on this computer.")
    }
    return at
}

/** Every client in one browser, opened again if it closes by itself. */
function readerWith(deps: Deps, log: Logger): Reader {
    let browser: Browser | null = null
    return {
        async read(login) {
            if (!browser?.isConnected()) browser = await deps.browser()
            return new Portal(browser, portalAddresses(), { ...deps.portal, log: line => log.warn(line) }).readClient(login)
        },
        async close() {
            await browser?.close().catch(() => { /* gone already */ })
            browser = null
        },
    }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export async function main(argv: string[], replaced: Partial<Deps> = {}): Promise<number> {
    const deps: Deps = {
        protector: windowsProtector, browser: openEdge, secret: readSecret, ask, now: () => new Date(),
        out: text => { process.stdout.write(`${text}\n`) }, echo: true, portal: {},
        running: RUNNING_FOLDER, wait: sleep, stop: new AbortController(), ...replaced,
    }
    const [command, ...args] = argv
    if (!command || command === "help" || command === "--help") { deps.out(HELP); return 0 }
    if (command === "version" || command === "--version") { deps.out(TAX_AGENT_VERSION); return 0 }
    if (!["setup", "enrol", "enroll", "clients", "probe", "check", "run"].includes(command)) { deps.out(HELP); return 2 }
    if (deps.protector === windowsProtector && process.platform !== "win32") { deps.out("This program runs on Windows, whose own protection keeps the logins."); return 2 }

    const dir = home()
    const data = join(dir, "data")
    try {
        privateFolders(data, join(dir, "logs"))
        const vault = new Vault(data, deps.protector)
        if (command === "clients") return await clients(args, vault, deps)
        const log = fileLogger(join(dir, "logs", "agent.log"), deps.echo)
        const path = join(data, "state.json")
        if (command === "probe") return await probe(args, vault, loadState(path), deps, log)

        let lock: { release(): void }
        try {
            lock = acquireLock(join(data, "agent.lock"), oneOfOurs)
        } catch (e) {
            if (!(e instanceof LockedError)) throw e
            log.error("The tax agent is already running here. If it's the service, stop it first: nizmo-tax-agent-service.exe stop")
            return 3
        }
        try {
            if (command === "setup") return await setup(args, path, deps)
            if (command === "enrol" || command === "enroll") return await enrol(args, path, log)
            return await sending(command, vault, path, new SavedRun(join(data, "run")), deps, log)
        } finally {
            lock.release()
        }
    } catch (e) {
        if (!["EPERM", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e
        deps.out("This needs an administrator. Open Command Prompt with Run as administrator and try again.")
        return 1
    }
}

async function clients([what, ...args]: string[], vault: Vault, deps: Deps): Promise<number> {
    if (what === "list") {
        const all = vault.list()
        for (const client of all) deps.out([client.taxNumber, client.name, client.refused && "the portal refused its password: set it again"].filter(Boolean).join("  "))
        deps.out(count(all.length, "client"))
        return 0
    }
    if (what === "import" && args.length) {
        // A path with spaces, typed without quotes, comes in pieces.
        const path = args.join(" ")
        let file: Buffer
        try {
            file = readFileSync(path)
        } catch (e) {
            deps.out((e as NodeJS.ErrnoException).code === "EBUSY" ? "The file is open in Excel. Close it and try again." : `There's no file to read at ${path}`)
            return 2
        }
        const { logins, skipped } = readClients(file)
        const done = vault.set(logins)
        for (const { line, why } of skipped) deps.out(`Row ${line} wasn't added: ${why}.`)
        deps.out(`${done.added} added, ${done.changed} changed, ${done.same} already here, ${skipped.length} not added.`)
        if (logins.length) deps.out("Delete the Excel file now: the logins are encrypted here, and it still shows them.")
        return skipped.length || !logins.length ? 1 : 0
    }
    const [taxNumber] = args
    if ((what === "set" || what === "remove") && taxNumber) {
        if (!taxNumberKey(taxNumber)) { deps.out(`${taxNumber} isn't a tax number.`); return 2 }
        if (what === "remove") {
            const removed = vault.remove(taxNumber)
            deps.out(removed ? `${taxNumber} was removed.` : `There's no client ${taxNumber} here.`)
            return removed ? 0 : 1
        }
        let username = ""
        try { username = vault.get(taxNumber)?.username ?? "" } catch { /* replaced now */ }
        username = (await deps.ask(username ? `Username (Enter keeps ${username}): ` : "Username: ")).trim() || username
        // Without the spaces at its ends, as from the Excel file.
        const password = username ? (await deps.secret("Password: ")).trim() : ""
        if (!username || !password) { deps.out("Nothing was saved: type both the username and the password."); return 2 }
        const done = vault.set([{ taxNumber, username, password }])
        deps.out(done.same ? `${taxNumber} already has this username and password.` : `${taxNumber} was saved. Try it: nizmo-tax-agent.exe probe ${taxNumber}`)
        return 0
    }
    deps.out(HELP)
    return 2
}

/** The other program, where there's one: by the answer to `setup`, or where its installer puts it until that's answered. */
function beside(state: State, deps: Deps): Other | null {
    const other = deps.other ?? otherOf(state.shared)
    return state.shared === false || (state.shared === null && !other.folder()) ? null : other
}

/** The one question of the install (§7.79): whether another program on this computer uses the tax portal. */
async function setup([answer, ...given]: string[], path: string, deps: Deps): Promise<number> {
    const typed = answer ? { alone: "no", shared: "yes" }[answer] : (await deps.ask("Is there another program that uses the tax portal on this computer, such as SadekSapExtractor? (yes or no): ")).trim().toLowerCase()
    const shared = ["yes", "y", "نعم"].includes(typed ?? "")
    if (!shared && !["no", "n", "لا"].includes(typed ?? "")) {
        deps.out("Nothing was saved. Answer yes or no: nizmo-tax-agent.exe setup")
        return 2
    }
    if (!shared) {
        saveState(path, { ...loadState(path), shared: false })
        deps.out("Saved. The agent starts at 8:00, or once the computer is on, and waits for no other program.")
        return 0
    }
    // A path with spaces, typed without quotes, comes in pieces.
    const folder = (given.join(" ") || otherProgram().folder() || await deps.ask(`It isn't in ${FOLDERS[0]}, nor on ${["D:", "E:", "F:"].join(", ")}. Type its folder: `)).trim().replace(/^"|"$/g, "")
    if (!folder || !existsSync(join(folder, "agent"))) {
        deps.out(folder ? `Nothing was saved. SadekSapExtractor isn't in ${folder}` : "Nothing was saved. Type the other program's folder.")
        return 2
    }
    readableFolder(deps.running)
    saveState(path, { ...loadState(path), shared: folder })
    deps.out(`Saved. The agent waits while the program in ${folder} runs, and says when it runs itself in ${join(deps.running, "running.json")}`)
    return 0
}

async function probe(args: string[], vault: Vault, state: State, deps: Deps, log: Logger): Promise<number> {
    const taxNumber = args.find(arg => !arg.startsWith("--"))
    if (!taxNumber || !taxNumberKey(taxNumber)) { deps.out("Give the client's tax number, such as: nizmo-tax-agent.exe probe 100200301"); return 2 }
    const login = vault.get(taxNumber)
    if (!login) { deps.out(`There's no client ${taxNumber} here. Add it: nizmo-tax-agent.exe clients set ${taxNumber}`); return 2 }
    if (login.refused) { deps.out(`The portal refused this password, and it isn't tried again until it's changed, so the account isn't locked: nizmo-tax-agent.exe clients set ${taxNumber}`); return 1 }
    const other = beside(state, deps), file = new RunningFile(deps.running)
    const later = (reading: string) => { deps.out(`${reading}. Try again once it's done.`); return 1 }
    const reading = other && readingNow(other, file)
    if (reading) return later(reading)
    const reader = deps.reader ?? readerWith(deps, log)
    try {
        if (other && !await begins(other, file, deps.now, deps.wait, deps.stop.signal)) return later(readingNow(other, file) ?? "Another program began reading the portal")
        const read = await reader.read(login)
        vault.note(login, { name: read.name })
        if (args.includes("--show")) deps.out(JSON.stringify(read, null, 2))
        deps.out(read.name || read.taxNumber)
        const names = { claims: "claim", letters: "letter", alerts: "alert", bell: "bell notification" } as const
        for (const [name, one] of Object.entries(names) as [keyof typeof names, string][]) {
            const section = read.sections[name]
            deps.out(`  ${section.ok ? count(section.items.length, one) : `${one}s: not read (${section.error})`}`)
        }
        return Object.values(read.sections).every(section => section.ok) ? 0 : 1
    } catch (e) {
        if (!(e instanceof PortalProblem)) throw e
        if (e.code === "PASSWORD_REFUSED") vault.note(login, { refused: true })
        deps.out(e.message)
        return 1
    } finally {
        await reader.close()
        if (other) file.clear()
    }
}

async function enrol([address, code]: string[], path: string, log: Logger): Promise<number> {
    const server = address ? serverOf(address) : null
    if (!server || !code) {
        log.error("Give Nizmo's address and the code from Company Settings, on the Client portal tab, such as: nizmo-tax-agent.exe enrol https://nizmo.vercel.app K7QD-2MXP")
        return 2
    }
    try {
        const paired = await new NizmoApi(server).enrol(code, { hostname: hostname(), version: TAX_AGENT_VERSION })
        saveState(path, { ...loadState(path), server, token: paired.token })
        log.info(`Enrolled as "${paired.name}" for ${paired.company}.`)
        if (loadState(path).shared === null) log.info("One question is left, whether another program here uses the tax portal: nizmo-tax-agent.exe setup")
        return 0
    } catch (e) {
        if (!(e instanceof ApiError)) throw e
        log.error(e.message)
        return 1
    }
}

/** Nizmo's address can be connected to, which asks nothing of it: so it's the portal that didn't answer. */
const reachable = (server: string) => (): Promise<boolean> => new Promise(resolve => {
    const { hostname: host, port, protocol } = new URL(server)
    const socket = connect({ host, port: Number(port) || (protocol === "http:" ? 80 : 443) })
    const say = (there: boolean) => { socket.destroy(); resolve(there) }
    socket.setTimeout(15_000, () => say(false))
    socket.once("connect", () => say(true)).once("error", () => say(false))
})

/** `check` and `run`, holding the folder's lock. */
async function sending(command: string, vault: Vault, path: string, saved: SavedRun, deps: Deps, log: Logger): Promise<number> {
    const state = loadState(path)
    const { server, token } = state
    if (!server || !token) { log.error("This computer isn't paired with Nizmo yet: nizmo-tax-agent.exe enrol ADDRESS CODE"); return 2 }
    const { stop, now, wait } = deps
    const reader = deps.reader ?? readerWith(deps, log)
    const onStop = () => {
        log.info("Stopping.")
        stop.abort()
        // What's being read ends with its browser.
        void reader.close()
    }
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, onStop)
    const api = new NizmoApi(server, token, deps.apiWaits)

    const other = beside(state, deps), file = new RunningFile(deps.running)
    let turn: Turn = ALONE
    if (other) {
        try {
            readableFolder(deps.running)
            file.tidy()
        } catch (e) { log.warn((e as Error).message) }
        turn = turnWith({ other, file, signal: stop.signal, log, now, wait, onWait: () => reader.close() })
        log.info(other.folder() ? `It waits whenever the program in ${other.folder()} is running.` : "The other program isn't in its folder any more. If it moved: nizmo-tax-agent.exe setup")
    }
    const run = (): Promise<Outcome> => runOnce({
        vault, api, reader, log, saved, now, turn, signal: stop.signal, online: deps.online ?? reachable(server),
        ended: lastAt => {
            state.lastRunDay = turnOf(lastAt)
            saveState(path, state)
        },
    })
    try {
        if (command === "check") {
            const outcome = await run()
            if (outcome === "empty") log.error("There are no clients on this computer yet: nizmo-tax-agent.exe clients import FILE")
            if (outcome === "later" || outcome === "stopped") log.info("What was read is kept: check goes on from there, and so does the service.")
            return outcome === "done" ? 0 : 1
        }
        log.info(`Tax agent ${TAX_AGENT_VERSION} started: every day at 8:00, sending to ${server}.`)
        await daily({
            run, unfinished: () => saved.unfinished(), lastRunDay: () => state.lastRunDay, signal: stop.signal, log, now,
            wait: (ms, signal) => { if (other) file.tidy(); return wait(ms, signal) },
        })
        return 0
    } finally {
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.off(signal, onStop)
    }
}

// Run when started as a program, not when imported by a test.
if (typeof require !== "undefined" && require.main === module) {
    main(process.argv.slice(2)).then(code => process.exit(code), e => {
        process.stderr.write(`${(e as Error).message}\n`)
        process.exit(1)
    })
}
