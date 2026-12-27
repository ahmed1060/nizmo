import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { main, type Deps } from "../src/main"
import { begins, NO_OTHER, otherProgram, readingNow } from "../src/other"
import { processLine, PYTHON } from "../src/processes"
import { PortalProblem } from "../src/portal"
import { RunningFile, stamp } from "../src/running"
import { loadState, saveState } from "../src/state"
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
        expect(processLine(`"python.exe","4120","Console","1","51,200 K"\r\n`, 4120, PYTHON)).toBe(true)
        expect(processLine(`"pythonw.exe","4120","Services","0","51,200 K"\r\n`, 4120, PYTHON)).toBe(true)
        expect(processLine(`"svchost.exe","4120","Services","0","9,200 K"\r\n`, 4120, PYTHON)).toBe(false)
        expect(processLine(`"python.exe","41201","Console","1","51,200 K"\r\n`, 4120, PYTHON)).toBe(false)
        expect(processLine(`"nizmo-tax-agent.exe","4120","Services","0","51,200 K"\r\n`, 4120, "nizmo-tax-agent\\.exe")).toBe(true)
        expect(processLine(`"svchost.exe","4120","Services","0","9,200 K"\r\n`, 4120, "nizmo-tax-agent\\.exe")).toBe(false)
        expect(processLine("INFO: No tasks are running which match the specified criteria.\r\n", 4120, PYTHON)).toBe(false)
    })
})

describe("the file that says this one runs", () => {
    const file = (pid: number, alive: number[] = []) => new RunningFile(folder, pid, which => alive.includes(which))
    const path = () => join(folder, "running.json")
    it("has the two things agreed with the other program, and is cleared by its own process alone", () => {
        const mine = file(7)
        mine.put(new Date(2026, 11, 28, 8))
        const kept = JSON.parse(readFileSync(path(), "utf8"))
        expect(Object.keys(kept)).toEqual(["pid", "startedAt"])
        expect(kept.pid).toBe(7)
        expect(kept.startedAt).toMatch(/^2026-12-28T08:00:00[+-]\d\d:\d\d$/)
        expect(+new Date(stamp(new Date(2026, 11, 28, 8)))).toBe(+new Date(2026, 11, 28, 8))
        file(8, [7]).clear()
        expect(existsSync(path())).toBe(true)
        mine.clear()
        expect(existsSync(path())).toBe(false)
    })
    it("is tidied where a crash left it, never while another is reading", () => {
        file(7).put(new Date())
        file(8, [7]).tidy()
        expect(existsSync(path())).toBe(true)
        file(8).tidy()
        expect(existsSync(path())).toBe(false)
        // Its own, which couldn't be cleared at the time.
        file(7).put(new Date())
        file(7, [7]).tidy()
        expect(existsSync(path())).toBe(false)
        const reading = file(7, [7])
        reading.put(new Date())
        reading.tidy()
        expect(existsSync(path())).toBe(true)
    })
    it("is of one reader at a time, the service or a client tried by hand", async () => {
        const service = file(7, [7, 8]), hand = file(8, [7, 8]), { signal } = new AbortController()
        const during = (act: () => void) => async () => act()
        // The service waits for the one by hand, and the other way round.
        expect(await begins(NO_OTHER, hand, () => new Date(), during(() => {}), signal)).toBe(true)
        expect(readingNow(NO_OTHER, service)).toContain("already reading the portal")
        expect(readingNow(NO_OTHER, hand)).toBeNull()
        hand.clear()
        expect(readingNow(NO_OTHER, service)).toBeNull()
        // Begun together, the last to say so goes on, and its file is left there.
        expect(await begins(NO_OTHER, service, () => new Date(), during(() => hand.put(new Date())), signal)).toBe(false)
        expect(service.held).toBe(false)
        expect(JSON.parse(readFileSync(path(), "utf8")).pid).toBe(8)
        // The other program began just then.
        expect(await begins({ folder: () => null, running: () => true }, file(9), () => new Date(), during(() => {}), signal)).toBe(false)
    })
})

/** The twelve cases the owner went through (§7.79), each a whole server on a clock of its own. */
describe("the office's server", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
    const said = (when: Date) => `${when.getDate()} ${when.getHours()}:${String(when.getMinutes()).padStart(2, "0")}`
    const HOUR = 3_600_000
    /** The other program: when it means to start, how long it takes, and whether it waits for this one yet. */
    type His = { at: Date; hours: number; waits?: boolean }

    async function server({ shared = true, clients = 3, last = "2026-12-23" }: { shared?: boolean; clients?: number; last?: string | null } = {}) {
        const home = mkdtempSync(join(tmpdir(), "tax-server-")), ours = join(home, "programdata"), path = join(home, "data", "state.json")
        const nizmo = await fakeNizmo()
        mkdirSync(join(home, "data"))
        const vault = new Vault(join(home, "data"), standInProtector)
        const login = (n: number, password = "p") => ({ taxNumber: String(101 + n), username: "u", password })
        vault.set(Array.from({ length: clients }, (_, n) => login(n)))
        saveState(path, { server: nizmo.url, token: nizmo.state.token, lastRunDay: last, shared: shared ? "C:\\SadekSapExtractor" : false })
        const seen = { reads: [] as string[], his: [] as string[], together: [] as string[], sent: [] as string[] }
        return {
            nizmo, vault, login, seen, ours: join(ours, "running.json"),
            log: () => readFileSync(join(home, "logs", "agent.log"), "utf8"),
            state: () => loadState(path),
            /** On from one time to another. `dies`: the reading, counted from 1, it's cut off in the middle of, as by a power cut. */
            async on({ from, to, his = [], command = "run", dies = Infinity, portal = () => null, online = () => true }: {
                from: Date; to: Date; his?: His[]; command?: string; dies?: number
                portal?: (taxNumber: string, now: Date) => "NO_ANSWER" | "PASSWORD_REFUSED" | null; online?: (now: Date) => boolean
            }) {
                vi.stubEnv("NIZMO_TAX_AGENT_HOME", home)
                rmSync(join(home, "data", "agent.lock"), { force: true })
                let clock = +from, open = false, readings = 0, requests = nizmo.state.requests
                const stop = new AbortController(), began = new Map<His, number>()
                const busy = () => [...began].some(([one, since]) => clock < since + one.hours * HOUR)
                const pass = (ms: number) => {
                    for (const until = clock + ms; clock < until && !stop.signal.aborted;) {
                        clock = Math.min(until, clock + 20_000)
                        for (const one of his) {
                            if (began.has(one) || clock < +one.at || (one.waits !== false && existsSync(ours) && existsSync(join(ours, "running.json")))) continue
                            began.set(one, clock)
                            seen.his.push(said(new Date(clock)))
                        }
                        if (clock >= +to) stop.abort()
                    }
                }
                pass(20_000)
                let died = () => {}
                const cut = new Promise<number>(resolve => { died = () => resolve(-1) })
                const deps: Partial<Deps> = {
                    protector: standInProtector, out: () => {}, echo: false, apiWaits: [1, 1], stop, now: () => new Date(clock), running: ours, online: async () => online(new Date(clock)),
                    wait: async ms => {
                        if (nizmo.state.requests > requests) { requests = nizmo.state.requests; seen.sent.push(said(new Date(clock))) }
                        if (open && busy()) seen.together.push(`browser open ${said(new Date(clock))}`)
                        if (busy() && ms === 60_000 && existsSync(join(ours, "running.json"))) seen.together.push(`says it's reading as it waits ${said(new Date(clock))}`)
                        pass(ms)
                    },
                    reader: {
                        async read(one) {
                            open = true
                            if (busy()) seen.together.push(one.taxNumber)
                            expect(existsSync(join(ours, "running.json")), "says it's reading").toBe(shared)
                            seen.reads.push(`${said(new Date(clock))} ${one.taxNumber}`)
                            if (++readings === dies) { died(); return new Promise(() => {}) }
                            const wrong = online(new Date(clock)) ? portal(one.taxNumber, new Date(clock)) : "NO_ANSWER"
                            pass(120_000)
                            if (wrong) throw new PortalProblem(wrong, wrong)
                            return read(one)
                        },
                        async close() { open = false },
                    },
                    // On its own, this throws if it's ever looked for.
                    other: { folder: () => "C:\\SadekSapExtractor", running: () => { if (!shared) throw new Error("looked for the other program"); return busy() } },
                }
                return Promise.race([main([command], deps), cut])
            },
            async end() { vi.unstubAllEnvs(); await nizmo.close() },
        }
    }
    const reads = (...lines: string[]) => lines

    it("1. on all night: the other at 7:00, and this one at 8:00, or once it's done", async () => {
        const early = await server()
        await early.on({ from: at(24, 1), to: at(24, 20), his: [{ at: at(24, 7), hours: 0.5 }] })
        expect(early.seen).toMatchObject({ reads: reads("24 8:00 101", "24 8:02 102", "24 8:04 103"), his: ["24 7:00"], together: [] })
        await early.end()
        const late = await server()
        await late.on({ from: at(24, 1), to: at(24, 20), his: [{ at: at(24, 7), hours: 2.5 }] })
        expect(late.seen.reads[0]).toMatch(/^24 9:3[01] 101$/)
        expect(late.seen).toMatchObject({ together: [], his: ["24 7:00"] })
        expect(late.seen.reads).toHaveLength(3)
        expect(late.nizmo.runs).toHaveLength(1)
        await late.end()
    })

    it("2. on at 9:00 and this one first: the other waits for it", async () => {
        const office = await server()
        await office.on({ from: at(24, 9), to: at(24, 20), his: [{ at: at(24, 9, 3), hours: 2 }] })
        expect(office.seen).toMatchObject({ reads: reads("24 9:00 101", "24 9:02 102", "24 9:04 103"), together: [] })
        expect(office.seen.his[0]).toMatch(/^24 9:0[67]$/)
        expect(existsSync(office.ours)).toBe(false)
        await office.end()
    })

    it("3. on at 9:00 and the other first: this one waits", async () => {
        const office = await server()
        await office.on({ from: at(24, 9), to: at(24, 20), his: [{ at: at(24, 9), hours: 2 }] })
        expect(office.seen).toMatchObject({ his: ["24 9:00"], together: [] })
        expect(office.seen.reads[0]).toMatch(/^24 11:0[01] 101$/)
        expect(office.seen.reads).toHaveLength(3)
        await office.end()
    })

    it("the other not waiting yet, before its own change: this one finishes its client, waits, and goes on from the next", async () => {
        const office = await server()
        await office.on({ from: at(24, 9), to: at(24, 20), his: [{ at: at(24, 9, 3), hours: 2, waits: false }] })
        expect(office.seen.reads.slice(0, 2)).toEqual(["24 9:00 101", "24 9:02 102"])
        expect(office.seen.reads[2]).toMatch(/^24 11:0\d 103$/)
        expect(office.seen).toMatchObject({ his: ["24 9:03"], together: [] })
        expect(office.nizmo.runs).toHaveLength(1)
        await office.end()
    })

    it("4. the other past midnight: this one waits, and dates what it reads by the day it read it", async () => {
        const office = await server({ clients: 1 })
        await office.on({ from: at(24, 7), to: at(25, 12), his: [{ at: at(24, 7), hours: 19 }] })
        // The night's, then the morning's own.
        expect(office.seen.reads[0]).toMatch(/^25 2:0\d 101$/)
        expect(office.seen.reads.slice(1)).toEqual(["25 8:00 101"])
        expect(office.seen.together).toEqual([])
        expect(office.nizmo.sent.map(client => client.readOn)).toEqual(["2026-12-25", "2026-12-25"])
        await office.end()
    })

    it("5. the other doesn't run that day: this one starts at 8:00", async () => {
        const office = await server()
        await office.on({ from: at(24, 1), to: at(24, 20) })
        expect(office.seen.reads[0]).toBe("24 8:00 101")
        await office.end()
    })

    it("6. this one cut off and its file left: a process that isn't there is no reason to wait, and the file is cleared once it's on again", async () => {
        const office = await server()
        await office.on({ from: at(24, 8), to: at(24, 20), dies: 2 })
        expect(existsSync(office.ours)).toBe(true)
        // Another number, of a process that ended.
        writeFileSync(office.ours, JSON.stringify({ pid: 2 ** 30, startedAt: "2026-12-24T08:00:00+02:00" }))
        await office.on({ from: at(24, 9), to: at(24, 20) })
        expect(existsSync(office.ours)).toBe(false)
        expect(office.nizmo.runs).toHaveLength(1)
        await office.end()
        // The other's, left the same way: `isn't stopped by a file` above.
    })

    for (const shared of [false, true]) describe(shared ? "beside the other program" : "by itself", () => {
        it("7. off all day, it reads once it's on: one run, however many days it was off", async () => {
            const office = await server({ shared, last: "2026-12-20" })
            await office.on({ from: at(24, 15), to: at(24, 23) })
            expect(office.seen.reads).toEqual(["24 15:00 101", "24 15:02 102", "24 15:04 103"])
            expect(office.nizmo.runs).toHaveLength(1)
            expect(office.nizmo.state.requests).toBe(1)
            await office.end()
        })

        it("8. the internet cut: it goes on from the client it was on, half an hour later, so many times a day", async () => {
            const office = await server({ shared })
            await office.on({ from: at(24, 8), to: at(24, 20), online: now => now < at(24, 8, 1) || now >= at(24, 9) })
            expect(office.seen.reads.map(line => line.split(" ")[2])).toEqual(["101", "102", "102", "102", "103"])
            expect(office.seen.reads[2]).toMatch(/^24 8:3\d 102$/)
            expect(office.nizmo.runs[0].failed).toEqual([])
            expect(office.nizmo.state.requests).toBe(1)
            await office.end()

            const all = await server({ shared, clients: 1 })
            await all.on({ from: at(24, 8), to: at(25, 7, 59), online: () => false })
            expect(all.seen.reads).toHaveLength(5)
            expect(all.nizmo.state.requests).toBe(0)
            await all.on({ from: at(25, 8), to: at(25, 12) })
            expect(all.nizmo.sent).toHaveLength(1)
            await all.end()
        })

        it("9. the portal doesn't answer for a client: tried again at the end, then named", async () => {
            const office = await server({ shared })
            await office.on({ from: at(24, 8), to: at(24, 20), portal: taxNumber => (taxNumber === "101" ? "NO_ANSWER" : null) })
            expect(office.seen.reads.map(line => line.split(" ")[2])).toEqual(["101", "102", "103", "101"])
            expect(office.nizmo.runs[0].failed).toMatchObject([{ taxNumber: "101", error: "NO_ANSWER" }])
            await office.end()
        })

        it("10. a password refused is tried once, whatever the days, until it's changed", async () => {
            const office = await server({ shared, clients: 1 })
            await office.on({ from: at(24, 8), to: at(26, 12), portal: () => "PASSWORD_REFUSED" })
            expect(office.seen.reads).toHaveLength(1)
            expect(office.nizmo.runs.map(end => end.failed[0].error)).toEqual(["PASSWORD_REFUSED", "PASSWORD_REFUSED", "PASSWORD_REFUSED"])
            office.vault.set([office.login(0, "new")])
            await office.on({ from: at(27, 8), to: at(27, 12) })
            expect(office.seen.reads).toHaveLength(2)
            expect(office.nizmo.sent).toHaveLength(1)
            await office.end()
        })

        it("11. cut off in the middle, it goes on from that client: the ones before aren't read again", async () => {
            const office = await server({ shared })
            expect(await office.on({ from: at(24, 8), to: at(24, 20), dies: 2 })).toBe(-1)
            expect(office.nizmo.state.requests).toBe(0)
            await office.on({ from: at(24, 10), to: at(24, 20) })
            expect(office.seen.reads).toEqual(["24 8:00 101", "24 8:02 102", "24 10:00 102", "24 10:02 103"])
            expect(office.nizmo.sent.map(client => client.taxNumber)).toEqual(["101", "102", "103"])
            expect(office.nizmo.runs).toHaveLength(1)
            await office.end()

            // On again only the next day: the rest is read then, and counts for that day.
            const next = await server({ shared })
            await next.on({ from: at(24, 8), to: at(24, 20), dies: 2 })
            await next.on({ from: at(25, 9), to: at(25, 20) })
            expect(next.seen.reads).toEqual(["24 8:00 101", "24 8:02 102", "25 9:00 102", "25 9:02 103"])
            expect(next.nizmo.sent.map(client => client.readOn)).toEqual(["2026-12-24", "2026-12-25", "2026-12-25"])
            expect(next.state().lastRunDay).toBe("2026-12-25")
            await next.end()
        })

        it("12. Nizmo refuses the server: it stops, says why, and tries the next day, reading none again first", async () => {
            const office = await server({ shared })
            office.nizmo.state.answers = [{ status: 409, code: "TAX_SERVER_REVOKED" }]
            await office.on({ from: at(24, 8), to: at(25, 7, 59) })
            expect(office.nizmo.state.requests).toBe(1)
            expect(office.log()).toContain("Pair it again with a new code")
            await office.on({ from: at(25, 8), to: at(25, 20) })
            // Yesterday's are sent, then today's own.
            expect(office.nizmo.runs).toHaveLength(2)
            expect(office.seen.reads).toHaveLength(6)
            expect(office.nizmo.sent.map(client => client.readOn)).toEqual([..."123"].map(() => "2026-12-24").concat([..."123"].map(() => "2026-12-25")))
            await office.end()
        })
    })

    it("by hand it waits too, and leaves the day read", async () => {
        const office = await server()
        expect(await office.on({ from: at(24, 10), to: at(24, 20), command: "check", his: [{ at: at(24, 10), hours: 1 }] })).toBe(0)
        expect(office.seen.reads[0]).toMatch(/^24 11:0\d 101$/)
        expect(office.state().lastRunDay).toBe("2026-12-24")
        await office.on({ from: at(24, 12), to: at(24, 20) })
        expect(office.seen.reads).toHaveLength(3)
        await office.end()
    })
})
