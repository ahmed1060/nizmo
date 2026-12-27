import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ExcelJS from "exceljs"
import type { Browser } from "playwright-core"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { COMMANDS, HELP, main, portalAddresses, type Deps } from "../src/main"
import { PORTAL } from "../src/portal"
import { TAX_AGENT_VERSION } from "../src/version"
import { BROWSER_TEST_MS, PORTAL_WAIT_MS, testBrowser } from "./browser"
import { DELTA, fakePortal } from "./fake-portal"
import { fakeNizmo } from "./fake-nizmo"
import { standInProtector } from "./stand-ins"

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
const type = (line: string[], deps: Partial<Deps> = {}) => main(line, { protector: standInProtector, out: text => out.push(text), echo: false, apiWaits: [1, 1], ...deps })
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
