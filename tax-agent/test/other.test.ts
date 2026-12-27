import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { main, type Deps } from "../src/main"
import { otherProgram, processLine } from "../src/other"
import { saveState } from "../src/state"
import { Vault } from "../src/vault"
import { fakeNizmo } from "./fake-nizmo"
import { read, standInProtector } from "./stand-ins"

/** The office's own program on the same server (§7.79): the agent never reads the portal while it does. */

// On Windows every command starts PowerShell to close its folders, and the first start on a new computer takes seconds.
vi.setConfig({ testTimeout: 30_000 })

let folder: string
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "tax-other-")) })
const running = (text: string) => { mkdirSync(join(folder, "data"), { recursive: true }); writeFileSync(join(folder, "data", "running.json"), text) }

describe("whether it's running", () => {
    const other = (alive: number[] = []) => otherProgram([join(folder, "nowhere"), folder], pid => alive.includes(pid))
    it("is told by its file, and by its process being there", () => {
        expect(other([7]).running()).toBe(false)
        running(JSON.stringify({ pid: 7, started: "2026-12-24T07:00:01", args: ["run", "--once", "daily"] }))
        expect(other([7]).running()).toBe(true)
        // Left behind by a power cut.
        expect(other([8]).running()).toBe(false)
    })
    it("isn't stopped by a file cut short, or one that names no process", () => {
        for (const text of ["", "{\"pid\"", "null", "[]", "{\"pid\":\"7 /F\"}", "{\"pid\":-7}"]) {
            running(text)
            expect(other([7, -7]).running(), text).toBe(false)
        }
    })
    it("says where it is, or that it isn't here", () => {
        expect(other().folder()).toBe(folder)
        rmSync(folder, { recursive: true })
        expect(other().folder()).toBeNull()
        expect(other().running()).toBe(false)
    })
    it("knows its process from another that has the number now", () => {
        expect(processLine(`"python.exe","4120","Console","1","51,200 K"\r\n`, 4120)).toBe(true)
        expect(processLine(`"pythonw.exe","4120","Services","0","51,200 K"\r\n`, 4120)).toBe(true)
        expect(processLine(`"svchost.exe","4120","Services","0","9,200 K"\r\n`, 4120)).toBe(false)
        expect(processLine(`"python.exe","41201","Console","1","51,200 K"\r\n`, 4120)).toBe(false)
        expect(processLine("INFO: No tasks are running which match the specified criteria.\r\n", 4120)).toBe(false)
    })
})

describe("the service beside it", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
    const said = (when: Date) => `${when.getDate()} ${when.getHours()}:${String(when.getMinutes()).padStart(2, "0")}`

    /** The service, on a clock of its own: each client takes two minutes. `busy` is when the other program runs. */
    async function live({ from, hours, busy, last = "2026-12-23", clients = 3, command = "run", here = true, answers = [] }: { from: Date; hours: number; busy: [Date, Date][]; last?: string | null; clients?: number; command?: string; here?: boolean; answers?: { status: number }[] }) {
        const home = mkdtempSync(join(tmpdir(), "tax-beside-"))
        const nizmo = await fakeNizmo()
        nizmo.state.answers = answers
        process.env.NIZMO_TAX_AGENT_HOME = home
        try {
            mkdirSync(join(home, "data"))
            const vault = new Vault(join(home, "data"), standInProtector)
            vault.set(Array.from({ length: clients }, (_, n) => ({ taxNumber: String(101 + n), username: "u", password: "p" })))
            saveState(join(home, "data", "state.json"), { server: nizmo.url, token: nizmo.state.token, lastRunDay: last })
            let clock = +from
            const stop = new AbortController(), reads: string[] = [], together: string[] = []
            let open = false
            const isBusy = () => busy.some(([start, end]) => clock >= +start && clock < +end)
            const pass = (ms: number) => { clock += ms; if (clock >= +from + hours * 3_600_000) stop.abort() }
            const deps: Partial<Deps> = {
                protector: standInProtector, out: () => {}, echo: false, apiWaits: [1, 1], stop, now: () => new Date(clock),
                wait: async ms => { if (open && isBusy()) together.push(`browser open ${said(new Date(clock))}`); pass(ms) },
                other: { folder: () => (here ? "C:\\SadekSapExtractor" : null), running: isBusy },
                reader: {
                    async read(login) {
                        open = true
                        if (isBusy()) together.push(login.taxNumber)
                        reads.push(`${said(new Date(clock))} ${login.taxNumber}`)
                        pass(120_000)
                        return read(login)
                    },
                    async close() { open = false },
                },
            }
            const code = await main([command], deps)
            return { reads, together, code, runs: nizmo.runs.length, days: [...new Set(nizmo.sent.map(client => client.readOn))] }
        } finally {
            delete process.env.NIZMO_TAX_AGENT_HOME
            await nizmo.close()
        }
    }

    it("on all night: the other starts at 7:00, and this one once it's done", async () => {
        const seen = await live({ from: at(24, 5), hours: 10, busy: [[new Date(+at(24, 7) + 20_000), at(24, 9, 30)]] })
        expect(seen).toMatchObject({ reads: ["24 9:30 101", "24 9:32 102", "24 9:34 103"], together: [], runs: 1 })
    })
    it("switched on at 9:00: the same, whether it's signed in to at once or later", async () => {
        const soon = await live({ from: at(24, 9), hours: 8, busy: [[at(24, 9, 4), at(24, 11)]] })
        expect(soon).toMatchObject({ reads: ["24 11:00 101", "24 11:02 102", "24 11:04 103"], together: [], runs: 1 })
        // Signed in to after this one began: it stops after the client it's on, and goes on from there.
        const later = await live({ from: at(24, 9), hours: 8, busy: [[at(24, 9, 8), at(24, 11)]] })
        expect(later).toMatchObject({ reads: ["24 9:05 101", "24 9:07 102", "24 11:00 103"], together: [], runs: 1 })
    })
    it("switched on at 15:00, after days off: one run, after the other's", async () => {
        const seen = await live({ from: at(24, 15), hours: 8, last: "2026-12-20", busy: [[at(24, 15, 4), at(24, 18)]] })
        expect(seen).toMatchObject({ reads: ["24 18:00 101", "24 18:02 102", "24 18:04 103"], together: [], runs: 1 })
        const later = await live({ from: at(24, 15), hours: 8, last: "2026-12-20", busy: [[at(24, 15, 6), at(24, 18)]] })
        expect(later).toMatchObject({ reads: ["24 15:05 101", "24 18:00 102", "24 18:02 103"], together: [], runs: 1 })
    })
    it("where the other doesn't run, this one starts five minutes after its hour", async () => {
        expect((await live({ from: at(24, 5), hours: 5, busy: [] })).reads[0]).toBe("24 8:05 101")
        expect((await live({ from: at(24, 9), hours: 5, busy: [] })).reads[0]).toBe("24 9:05 101")
    })
    it("where the other isn't on this computer, there's nothing to wait for", async () => {
        expect((await live({ from: at(24, 5), hours: 5, busy: [], here: false })).reads[0]).toBe("24 8:00 101")
    })
    it("the other done after midnight: the day's run still comes, dated the day it reads, and the next day's too", async () => {
        const seen = await live({ from: at(24, 15), hours: 20, clients: 1, busy: [[at(24, 15), at(25, 2)]] })
        expect(seen).toMatchObject({ reads: ["25 2:00 101", "25 8:05 101"], together: [], runs: 2, days: ["2026-12-25"] })
    })
    it("a run the connection stopped, kept waiting past midnight, goes on with the new day's date", async () => {
        const lost = Array.from({ length: 3 }, () => ({ status: 503 }))
        const seen = await live({ from: at(24, 20), hours: 8, clients: 2, answers: lost, busy: [[at(24, 20, 30), at(25, 2)]] })
        expect(seen).toMatchObject({ together: [], runs: 1, days: ["2026-12-25"] })
        expect(seen.reads[0]).toBe("24 20:05 101")
        expect(seen.reads.slice(1).every(line => line.startsWith("25 2:"))).toBe(true)
    })
    it("by hand it waits too, and starts at once where the other isn't running", async () => {
        expect(await live({ from: at(24, 10), hours: 8, command: "check", busy: [[at(24, 9), at(24, 11)]] })).toMatchObject({ code: 0, together: [], reads: ["24 11:00 101", "24 11:02 102", "24 11:04 103"] })
        expect((await live({ from: at(24, 10), hours: 8, command: "check", busy: [] })).reads[0]).toBe("24 10:00 101")
    })
})
