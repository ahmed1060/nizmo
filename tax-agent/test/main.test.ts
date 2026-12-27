import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ExcelJS from "exceljs"
import type { Browser } from "playwright-core"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { COMMANDS, HELP, main, portalAddresses, type Deps } from "../src/main"
import { PORTAL } from "../src/portal"
import { loadState } from "../src/state"
import { TAX_AGENT_VERSION } from "../src/version"
import { BROWSER_TEST_MS, PORTAL_WAIT_MS, testBrowser } from "./browser"
import { DELTA, fakePortal } from "./fake-portal"
import { fakeNizmo } from "./fake-nizmo"
import { read, standInProtector } from "./stand-ins"

/** The program as it's typed at the office's server: every command, whole. Made-up clients. */

// On Windows every command starts PowerShell to close its folders, and the first start on a new computer takes seconds.
vi.setConfig({ testTimeout: 30_000 })

const real = await testBrowser()
afterAll(async () => { await real?.close() })

let dir: string, out: string[]
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tax-main-"))
    out = []
    vi.stubEnv("NIZMO_TAX_AGENT_HOME", dir)
})
afterEach(() => vi.unstubAllEnvs())
const type = (line: string[], deps: Partial<Deps> = {}) => main(line, { protector: standInProtector, out: text => out.push(text), echo: false, apiWaits: [1, 1], running: join(dir, "programdata"), ...deps })
const typed = (username: string, password: string) => ({ ask: async () => username, secret: async () => password })
const log = () => readFileSync(join(dir, "logs", "agent.log"), "utf8")

/** Everything the program left on this computer. */
const files = (path = dir): string => readdirSync(path).map(name => join(path, name)).map(at => (statSync(at).isDirectory() ? files(at) : readFileSync(at, "utf8"))).join("\n")

describe("the logins", () => {
    it("come from an Excel file, a row that isn't whole named and the rest added", async () => {
        const book = new ExcelJS.Workbook()
        const sheet = book.addWorksheet("A")
        sheet.addRows([["Tax number", "Username", "Password"], ["100200301", "delta.tax", "Secret-1"], ["100200302", "nour", ""]])
        const path = join(dir, "the clients.xlsx")
        writeFileSync(path, Buffer.from(await book.xlsx.writeBuffer()))
        // Typed without quotes.
        expect(await type(["clients", "import", ...path.split(" ")])).toBe(1)
        expect(out).toEqual(["Row 3 wasn't added: no password.", "1 added, 0 changed, 0 already here, 1 not added.", expect.stringContaining("Delete the Excel file")])
        out = []
        expect(await type(["clients", "list"])).toBe(0)
        expect(out).toEqual(["100200301", "1 client"])
    })
    it("say when the file isn't there or isn't one", async () => {
        expect(await type(["clients", "import", "nowhere.xlsx"])).toBe(2)
        writeFileSync(join(dir, "a.csv"), "1,2,3")
        await expect(type(["clients", "import", join(dir, "a.csv")])).rejects.toThrow(/isn't an Excel/)
    })
    it("are typed one at a time, keeping the username with Enter, and forgotten", async () => {
        expect(await type(["clients", "set", "100200301"], typed("delta.tax", "Secret-1"))).toBe(0)
        expect(await type(["clients", "set", "100200301"], typed("", "Secret-2"))).toBe(0)
        // The spaces at its ends aren't part of it, as in the Excel file: it's the same password.
        expect(await type(["clients", "set", "100200301"], typed("", "  Secret-2 "))).toBe(0)
        expect(out.at(-1)).toBe("100200301 already has this username and password.")
        expect(await type(["clients", "set", "100200301"], typed("", ""))).toBe(2)
        expect(await type(["clients", "set", "abc"], typed("a", "b"))).toBe(2)
        expect(files() + out.join()).not.toMatch(/Secret|delta\.tax/)
        expect(await type(["clients", "remove", "100200301"])).toBe(0)
        expect(await type(["clients", "remove", "100200301"])).toBe(1)
    })
})

describe("the question at install", () => {
    const shared = () => loadState(join(dir, "data", "state.json")).shared
    it("is answered yes or no, and changes nothing until it is", async () => {
        expect(await type(["setup"], { ask: async () => "maybe" })).toBe(2)
        expect(await type(["setup", "other"])).toBe(2)
        expect(shared()).toBeNull()
        expect(await type(["setup"], { ask: async () => " No " })).toBe(0)
        expect(shared()).toBe(false)
    })
    it("with yes, keeps where the other program is, once it's there", async () => {
        const folder = join(dir, "the other program")
        expect(await type(["setup", "shared", folder])).toBe(2)
        expect(shared()).toBeNull()
        mkdirSync(join(folder, "agent"), { recursive: true })
        // With its spaces, typed without quotes.
        expect(await type(["setup", "shared", ...folder.split(" ")])).toBe(0)
        expect(shared()).toBe(folder)
        expect(out.at(-1)).toContain(join("programdata", "running.json"))
        expect(await type(["setup", "alone"])).toBe(0)
        expect(shared()).toBe(false)
    })
    it("is kept when the computer is paired again", async () => {
        const nizmo = await fakeNizmo()
        await type(["setup", "alone"])
        await type(["enrol", nizmo.url, "K7QD-2MXP"])
        expect(shared()).toBe(false)
        await nizmo.close()
    })
})

describe("one client tried by hand", () => {
    const other = (running: boolean) => ({ folder: () => "C:\\SadekSapExtractor", running: () => running })
    const says = () => existsSync(join(dir, "programdata", "running.json"))
    it("waits for its turn on the portal, and says it's reading", async () => {
        await type(["clients", "set", "101"], typed("a", "b"))
        let seen = false
        const reader = { read: async (login: Parameters<typeof read>[0]) => { seen = says(); return read(login) }, close: async () => {} }
        expect(await type(["probe", "101"], { other: other(true), reader })).toBe(1)
        expect(out.at(-1)).toContain("is running. Try again once it's done.")
        const wait = async () => {}
        expect(await type(["probe", "101"], { other: other(false), reader, wait })).toBe(0)
        expect([seen, says()]).toEqual([true, false])
        // The service reads: what started these tests is another process, and still there.
        const file = join(dir, "programdata", "running.json"), service = JSON.stringify({ pid: process.ppid, startedAt: "2026-12-28T08:00:00+02:00" })
        mkdirSync(join(dir, "programdata"), { recursive: true })
        writeFileSync(file, service)
        seen = false
        expect(await type(["probe", "101"], { other: other(false), reader, wait })).toBe(1)
        expect(out.at(-1)).toBe("The tax agent is already reading the portal, by itself or in another window. Try again once it's done.")
        expect([seen, readFileSync(file, "utf8")]).toEqual([false, service])
        rmSync(file)
        await type(["setup", "alone"])
        expect(await type(["probe", "101"], { other: other(true), reader })).toBe(0)
        expect(seen).toBe(false)
    })
})

describe("pairing", () => {
    it("asks for both the address and the code, and says when a code isn't good", async () => {
        const nizmo = await fakeNizmo()
        expect(await type(["enrol", "K7QD-2MXP"])).toBe(2)
        expect(await type(["enrol", "http://nizmo.vercel.app", "K7QD-2MXP"])).toBe(2)
        expect(await type(["enrol", nizmo.url, "WRONG"])).toBe(1)
        expect(await type(["enrol", nizmo.url, "K7QD-2MXP"])).toBe(0)
        expect(log()).toContain("Enrolled as \"Office server\" for Amana.")
        expect(log()).not.toContain("tok-1")
        await nizmo.close()
    })
    it("is refused while the service runs", async () => {
        await type(["clients", "list"])
        // What started these tests is another process, and still there.
        writeFileSync(join(dir, "data", "agent.lock"), String(process.ppid))
        // An address nothing answers at, so a test never reaches a real Nizmo.
        expect(await type(["enrol", "http://127.0.0.1:9", "K7QD-2MXP"])).toBe(3)
        expect(await type(["check"])).toBe(3)
        expect(log()).toContain("nizmo-tax-agent-service.exe stop")
        // A login is changed all the same.
        expect(await type(["clients", "set", "5"], typed("a", "b"))).toBe(0)
    })
    it("is asked for before anything is sent", async () => {
        expect(await type(["check"])).toBe(2)
        expect(await type(["run"])).toBe(2)
    })
})

describe.skipIf(!real)("the whole way, from the portal to Nizmo", () => {
    /** One of its own each time, as the program closes it. */
    const browser = async () => (await testBrowser()) as Browser
    it("probe shows a client and sends nothing; check sends it; a refused password is said and kept from being tried", async () => {
        const NOUR = { ...DELTA, username: "nour", password: "Right-9", taxNumber: "100200417", name: "نور" }
        const site = await fakePortal([DELTA, NOUR]), nizmo = await fakeNizmo()
        vi.stubEnv("NIZMO_TAX_PORTAL_TEST", JSON.stringify(site.at))
        const deps = { browser, portal: { timeoutMs: PORTAL_WAIT_MS, waitMs: 20 } }
        await type(["clients", "set", DELTA.taxNumber], typed(DELTA.username, DELTA.password))
        await type(["clients", "set", NOUR.taxNumber], typed(NOUR.username, "Wrong-9"))
        await type(["enrol", nizmo.url, "K7QD-2MXP"])
        const before = nizmo.state.requests
        out = []
        expect(await type(["probe", DELTA.taxNumber], deps)).toBe(0)
        expect(out).toEqual([DELTA.name, "  2 claims", "  3 letters", "  1 alert", "  1 bell notification"])
        expect(nizmo.state.requests).toBe(before)

        expect(await type(["check"], deps)).toBe(0)
        expect(nizmo.sent.map(client => client.name)).toEqual([DELTA.name])
        expect(nizmo.runs[0].failed).toMatchObject([{ taxNumber: NOUR.taxNumber, error: "PASSWORD_REFUSED" }])
        expect(log().trim().split("\n").at(-1)).toMatch(/Run: 1 sent, 1 not finished$/)

        const signIns = site.signIns()
        expect(await type(["probe", NOUR.taxNumber], deps)).toBe(1)
        expect(site.signIns()).toBe(signIns)
        out = []
        await type(["clients", "list"])
        expect(out[1]).toContain("the portal refused its password")

        // Nowhere on this computer, in the log, or in what was sent.
        for (const secret of [DELTA.username, DELTA.password, "Wrong-9"]) expect(files() + nizmo.everything() + out.join()).not.toContain(secret)
        await Promise.all([site.close(), nizmo.close()])
    }, BROWSER_TEST_MS)
})

describe("the program", () => {
    it("knows every command its help names, and nothing else", async () => {
        for (const command of COMMANDS) if (!["version", "help"].includes(command)) expect(HELP).toContain(`nizmo-tax-agent.exe ${command}`)
        expect(await type([])).toBe(0)
        expect(await type(["send"])).toBe(2)
        expect(await type(["clients", "show"])).toBe(2)
        expect(await type(["version"])).toBe(0)
        expect(out.at(-1)).toBe(TAX_AGENT_VERSION)
        expect(JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")).version).toBe(TAX_AGENT_VERSION)
    })
    it("types the logins on the tax portal alone, or on a stand-in on this computer", () => {
        expect(portalAddresses("")).toBe(PORTAL)
        const here = { workspace: "http://127.0.0.1:1", signIn: "http://127.0.0.1:2", sapApp: "http://127.0.0.1:1/a", odata: "http://127.0.0.1:1/b" }
        expect(portalAddresses(JSON.stringify(here))).toEqual(here)
        expect(() => portalAddresses(JSON.stringify({ ...here, signIn: "https://example.test" }))).toThrow(/only for a stand-in/)
    })
    it.skipIf(process.platform === "win32")("won't keep logins where Windows doesn't protect them", async () => {
        expect(await main(["clients", "list"], { out: text => out.push(text) })).toBe(2)
        expect(existsSync(join(dir, "data"))).toBe(false)
    })
})
