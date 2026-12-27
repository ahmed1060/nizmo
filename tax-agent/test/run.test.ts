import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SENT_MAX } from "@/lib/tax-server/received"
import { NizmoApi, serverOf } from "../src/api"
import { MOST_ITEMS } from "../src/parts"
import { PortalProblem, type ClientRead } from "../src/portal"
import { runOnce, type Reader } from "../src/run"
import { SavedRun } from "../src/saved"
import { daily, isDue, turnOf } from "../src/schedule"
import { claimOf, type PortalError } from "../src/sections"
import { loadState, saveState } from "../src/state"
import { Vault } from "../src/vault"
import { fakeNizmo } from "./fake-nizmo"
import { claim } from "./fake-portal"
import { read, standInProtector } from "./stand-ins"

/** A run, and when there is one (TAX_SERVER_BUILD_PLAN.md, Task 9). Made-up clients. */

const NOW = new Date("2026-12-24T05:00:03Z")
const log = () => {
    const lines: string[] = []
    const add = (line: string) => { lines.push(line) }
    return { lines, info: add, warn: add, error: add }
}

// Each client is on the disk before the next, which Windows takes its time over.
vi.setConfig({ testTimeout: 30_000 })

describe("a run", () => {
    let nizmo: Awaited<ReturnType<typeof fakeNizmo>>, vault: Vault, said: ReturnType<typeof log>, tried: string[], folder: string, clock: Date
    /** What the portal does for a client, in order; then it's read. */
    let portal: Record<string, (PortalError | Partial<ClientRead["sections"]>)[]>
    beforeEach(async () => {
        nizmo = await fakeNizmo()
        const data = mkdtempSync(join(tmpdir(), "tax-run-"))
        folder = join(data, "run")
        vault = new Vault(data, standInProtector)
        vault.set(["101", "102", "103"].map(taxNumber => ({ taxNumber, username: `u${taxNumber}`, password: `pw-${taxNumber}` })))
        said = log(); tried = []; portal = {}; clock = NOW
    })
    afterEach(() => nizmo.close())
    const reader: Reader = {
        async read(login) {
            tried.push(login.taxNumber)
            const next = portal[login.taxNumber]?.shift()
            if (typeof next === "string") throw new PortalProblem(next, `${next}.`)
            return read(login, next)
        },
        async close() { /* nothing open */ },
    }
    /** Each a program of its own, as after a restart: all it knows is what's on the disk. */
    const run = (over: Partial<Parameters<typeof runOnce>[0]> = {}) => runOnce({ vault, api: new NizmoApi(nizmo.url, nizmo.state.token, [1, 1]), reader, log: said, saved: new SavedRun(folder), now: () => clock, ...over })
    const kept = () => readdirSync(folder).sort()

    it("sends every client and the run's end in one request, once all are read, and keeps nothing after", async () => {
        const asked: number[] = []
        expect(await run({ reader: { ...reader, async read(login) { asked.push(nizmo.state.requests); return reader.read(login) } } })).toBe("done")
        expect(asked).toEqual([0, 0, 0])
        expect(nizmo.state.requests).toBe(1)
        expect(existsSync(join(folder, "run.json"))).toBe(false)
        expect(kept()).toEqual([])
        expect(nizmo.sent.map(client => [client.taxNumber, client.runId, client.readOn])).toEqual(["101", "102", "103"].map(n => [n, NOW.toISOString(), "2026-12-24"]))
        expect(nizmo.runs).toEqual([{ runId: NOW.toISOString(), failed: [] }])
        expect(said.lines.at(-1)).toBe("Run: 3 sent, 0 not finished")
        expect(vault.list()[0].name).toBe("Client 101")
    })

    it("names the ones it couldn't read, and never sends a username or password", async () => {
        portal = { "101": ["PASSWORD_REFUSED"], "102": ["OTHER_TAXPAYER"], "103": [{ claims: { ok: false, error: "SUBSCRIPTION" } }] }
        expect(await run()).toBe("done")
        expect(nizmo.runs[0].failed.map(client => [client.taxNumber, client.error])).toEqual([["101", "PASSWORD_REFUSED"], ["102", "OTHER_TAXPAYER"]])
        expect(said.lines.at(-1)).toBe("Run: 0 sent, 3 not finished")
        expect(nizmo.everything() + said.lines.join()).not.toMatch(/pw-10|u10/)
    })

    it("names more clients than one request takes in several, the run ending with the last", async () => {
        const many = Array.from({ length: 1_201 }, (_, n) => ({ taxNumber: String(5_000 + n), name: "x", error: "NO_ANSWER" as const }))
        await new NizmoApi(nizmo.url, nizmo.state.token, [1, 1]).end("r1", many)
        expect(nizmo.runs.map(part => [part.runId, part.more, part.failed.length])).toEqual([["r1", true, 500], ["r1", true, 500], ["r1", undefined, 201]])
        expect(nizmo.runs.flatMap(part => part.failed.map(client => client.taxNumber))).toEqual(many.map(client => client.taxNumber))
    })

    it("doesn't try a refused password again until it's changed, and says so each run", async () => {
        portal = { "101": ["PASSWORD_REFUSED"] }
        await run()
        await run()
        expect(tried.filter(n => n === "101")).toHaveLength(1)
        expect(nizmo.runs[1].failed).toMatchObject([{ taxNumber: "101", error: "PASSWORD_REFUSED" }])
        vault.set([{ taxNumber: "101", username: "u101", password: "new" }])
        await run()
        expect(nizmo.runs[2].failed).toEqual([])
    })

    it("reads again, once and at the end, a client the portal didn't answer for", async () => {
        portal = { "101": ["NO_ANSWER"], "102": ["NO_ANSWER", "NO_ANSWER"] }
        await run()
        expect(tried).toEqual(["101", "102", "103", "101", "102"])
        expect(nizmo.runs[0].failed.map(client => client.taxNumber)).toEqual(["102"])
        expect(said.lines.at(-1)).toBe("Run: 2 sent, 1 not finished")
    })

    it("tries three times where Nizmo is busy or the connection drops", async () => {
        nizmo.state.answers = [{ status: 503 }, { status: 0 }]
        expect(await run()).toBe("done")
        expect(nizmo.sent).toHaveLength(3)
    })

    it("the connection lost as they're sent, it sends them again later as the same run, reading none again", async () => {
        nizmo.state.answers = [{ status: 500 }, { status: 429 }, { status: 0 }]
        expect(await run()).toBe("later")
        expect(nizmo.sent).toEqual([])
        expect(kept()).toEqual(["101.json", "102.json", "103.json", "run.json"])
        clock = new Date("2026-12-25T07:00:00Z")
        expect(await run()).toBe("done")
        expect(tried).toEqual(["101", "102", "103"])
        expect(nizmo.runs.map(end => end.runId)).toEqual([NOW.toISOString()])
        expect(new Set(nizmo.sent.map(client => client.readOn))).toEqual(new Set(["2026-12-24"]))
    })

    it("stopped as it reads, it goes on from the client it was on, each with the day it was read", async () => {
        await expect(run({ reader: { ...reader, async read(login) { if (login.taxNumber === "102") throw new Error("Edge is gone"); return reader.read(login) } } })).resolves.toBe("later")
        expect(tried).toEqual(["101"])
        clock = new Date("2026-12-25T07:00:00Z")
        expect(await run()).toBe("done")
        expect(tried).toEqual(["101", "102", "103"])
        expect(nizmo.sent.map(client => [client.taxNumber, client.readOn])).toEqual([["101", "2026-12-24"], ["102", "2026-12-25"], ["103", "2026-12-25"]])
        expect(said.lines).toContain("Going on with the run that was stopped.")
    })

    it("the internet gone, it blames no client: it goes on from the one it was on", async () => {
        portal = { "102": ["NO_ANSWER"], "103": [{ letters: { ok: false, error: "NO_ANSWER" } }] }
        expect(await run({ online: async () => false })).toBe("later")
        expect(kept()).toEqual(["101.json", "run.json"])
        expect(await run({ online: async () => false })).toBe("later")
        expect(kept()).toEqual(["101.json", "102.json", "run.json"])
        expect(nizmo.state.requests).toBe(0)
        expect(await run()).toBe("done")
        expect(tried).toEqual(["101", "102", "102", "103", "103"])
        expect(nizmo.runs[0].failed).toEqual([])
        expect(said.lines.at(-1)).toBe("Run: 3 sent, 0 not finished")
    })

    it("a client the agent never lives to finish is left for the next run, and not signed in to all day", async () => {
        const saved = new SavedRun(folder)
        saved.open(NOW)
        // As three crashes in the middle of it leave it.
        for (let times = 0; times < 3; times++) saved.begin("101", NOW)
        expect(await run()).toBe("done")
        expect(tried).toEqual(["102", "103"])
        expect(nizmo.runs[0].failed).toMatchObject([{ taxNumber: "101", error: "NO_ANSWER" }])
    })

    it("a file of what's kept that a power cut spoiled is that client read again", async () => {
        nizmo.state.answers = Array.from({ length: 3 }, () => ({ status: 503 }))
        await run()
        writeFileSync(join(folder, "102.json"), "{\"taxNu")
        expect(await run()).toBe("done")
        expect(tried).toEqual(["101", "102", "103", "102"])
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["101", "102", "103"])
    })

    it("read while the computer's date was ahead, a client is read again once it's right", async () => {
        clock = new Date("2027-03-01T07:00:00Z")
        nizmo.state.answers = [{ status: 400, code: "TAX_DAY_AHEAD" }]
        expect(await run()).toBe("stopped")
        expect(said.lines.at(-1)).toMatch(/date is ahead/)
        clock = NOW
        expect(await run()).toBe("done")
        expect(new Set(nizmo.sent.map(client => client.readOn))).toEqual(new Set(["2026-12-24"]))
    })

    it("a client taken off the computer meanwhile isn't sent, nor named", async () => {
        nizmo.state.answers = Array.from({ length: 3 }, () => ({ status: 503 }))
        await run()
        vault.remove("102")
        expect(await run()).toBe("done")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["101", "103"])
        expect(nizmo.runs[0].failed).toEqual([])
        expect(kept()).toEqual([])
    })

    it("stops where Nizmo doesn't know this computer, or takes the Bookmark, says what to do, and keeps what it read", async () => {
        for (const [answer, words] of [[{ status: 401 }, /Pair it again/], [{ status: 409, code: "TAX_SERVER_REVOKED" }, /Pair it again/], [{ status: 409, code: "TAX_FROM_BOOKMARK" }, /Choose Office server/], [{ status: 403, code: "COMPANY_BANNED" }, /refused this computer/]] as const) {
            nizmo.state.answers = [answer]
            expect(await run()).toBe("stopped")
            expect(said.lines.at(-1)).toMatch(words)
        }
        // Read once in all, whatever was refused after.
        expect(tried).toEqual(["101", "102", "103"])
        expect(await run()).toBe("done")
        expect(tried).toHaveLength(3)
        expect(nizmo.sent).toHaveLength(3)
    })

    it("a client Nizmo fails on is sent once more, then again later as it was read, and leaves the others sent", async () => {
        nizmo.state.faults = ["101", "102", "102"]
        expect(await run()).toBe("later")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["103", "101"])
        expect(nizmo.runs).toEqual([])
        expect(await run()).toBe("done")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["103", "101", "102"])
        expect(tried).toEqual(["101", "102", "103"])
        expect(nizmo.runs[0].failed).toEqual([])
    })

    it("one it always fails on doesn't keep the run from ending", async () => {
        nizmo.state.faults = Array(9).fill("102")
        expect(await run()).toBe("later")
        expect(await run()).toBe("done")
        expect(nizmo.runs[0].failed).toMatchObject([{ taxNumber: "102", error: "NO_ANSWER" }])
        expect(said.lines.at(-1)).toBe("Run: 2 sent, 1 not finished")
    })

    it("the ones Nizmo had no time for are sent next, and the run ends once", async () => {
        nizmo.state.atOnce = 2
        expect(await run()).toBe("done")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["101", "102", "103"])
        expect(nizmo.state.requests).toBe(2)
        expect(nizmo.runs).toHaveLength(1)
    })

    it("a login changed, or a client removed, while it waits for its turn, is what counts", async () => {
        const used: string[] = []
        const reader: Reader = { read: async login => { used.push(`${login.taxNumber} ${login.password}`); return read(login) }, close: async () => {} }
        let turns = 0
        const take = async () => {
            if (++turns > 1) return
            vault.set([{ taxNumber: "101", username: "u", password: "New-1" }])
            vault.remove("102")
        }
        expect(await runOnce({ vault, api: new NizmoApi(nizmo.url, "tok-1"), reader, log: said, saved: new SavedRun(folder), turn: { take, leave: () => {} } })).toBe("done")
        expect(used).toEqual(["101 New-1", expect.stringMatching(/^103 /)])
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["101", "103"])
        expect(nizmo.runs[0].failed).toEqual([])
    })

    it("a client removed before the end isn't sent", async () => {
        const reader: Reader = { read: async login => { if (login.taxNumber === "103") vault.remove("101"); return read(login) }, close: async () => {} }
        expect(await runOnce({ vault, api: new NizmoApi(nizmo.url, "tok-1"), reader, log: said, saved: new SavedRun(folder) })).toBe("done")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(["102", "103"])
        expect(nizmo.runs[0].failed).toEqual([])
    })

    it("one whose clearing was cut short is over: none of its clients is read again", async () => {
        const saved = new SavedRun(folder)
        // A folder where a file should be: it can't be cleared as one.
        const stuck = join(folder, "999.json")
        const ended = () => mkdirSync(stuck)
        const go = () => runOnce({ vault, api: new NizmoApi(nizmo.url, "tok-1"), reader: { read: async login => { tried.push(login.taxNumber); return read(login) }, close: async () => {} }, log: said, saved, ended })
        expect(await go()).toBe("done")
        expect(saved.unfinished()).toBe(false)
        expect(said.lines.at(-1)).toContain("The next run clears it first.")
        // The next is a run of its own, once what was left is gone.
        rmSync(stuck, { recursive: true })
        writeFileSync(join(folder, "101.json"), JSON.stringify({ taxNumber: "101", sent: true, unfinished: false }))
        tried.length = 0
        expect(await go()).toBe("done")
        expect(tried).toEqual(["101", "102", "103"])
    })

    it("many clients go in as few requests as they fit in, every one of them sent", async () => {
        const all = Array.from({ length: 161 }, (_, n) => String(1_000 + n))
        for (const { taxNumber } of vault.list()) vault.remove(taxNumber)
        vault.set(all.map(taxNumber => ({ taxNumber, username: "u", password: "p" })))
        const text = "نص ".repeat(1_000)
        for (const taxNumber of all) portal[taxNumber] = [{ alerts: { ok: true, items: Array.from({ length: 10 }, (_, n) => ({ number: String(n), type: "تنبيه", importance: null, text, date: null })) } }]
        expect(await run()).toBe("done")
        expect(nizmo.sent.map(client => client.taxNumber)).toEqual(all)
        // 8 MB of them, 2 MB at a time.
        expect(nizmo.state.requests).toBeLessThanOrEqual(6)
        expect(nizmo.runs).toHaveLength(1)
    })

    describe("a client with more than Nizmo takes in one request", () => {
        const long = "نص ".repeat(1_300)
        const alerts = (count: number) => ({ ok: true as const, items: Array.from({ length: count }, (_, n) => ({ number: String(n), type: "تنبيه", importance: null, text: long, date: `2026-${String(1 + n % 12).padStart(2, "0")}-01` })) })
        const claims = (count: number) => ({ ok: true as const, items: Array.from({ length: count }, (_, n) => claimOf(claim({ claim_number: String(n + 1) })).claim) })
        const only = () => { for (const taxNumber of ["102", "103"]) vault.remove(taxNumber) }

        it("goes in several, each section whole, and is one client sent", async () => {
            only()
            portal = { "101": [{ claims: claims(3), alerts: alerts(250), bell: { ok: true, items: alerts(150).items.map(({ type: title, ...item }) => ({ ...item, title })) } }] }
            expect(await run()).toBe("done")
            expect(nizmo.sent.length).toBeGreaterThan(1)
            expect(new Set(nizmo.sent.map(client => client.runId)).size).toBe(1)
            const sections = nizmo.sent.flatMap(client => Object.entries(client.sections))
            expect(sections.map(([name, section]) => [name, section.ok && section.items.length])).toEqual([["CLAIMS", 3], ["LETTERS", 0], ["ALERTS", 250], ["BELL", 150]])
            expect(said.lines.at(-1)).toBe("Run: 1 sent, 0 not finished")
        })

        it("a list too long by itself keeps its newest lines, and the rest are still sent", async () => {
            only()
            portal = { "101": [{ claims: claims(3), alerts: alerts(600) }] }
            expect(await run()).toBe("done")
            const got = nizmo.sent.flatMap(client => client.sections.ALERTS ?? []).flatMap(section => section.ok ? section.items as { date: string }[] : [])
            expect(got.length).toBeGreaterThan(100)
            expect(got.length).toBeLessThan(600)
            expect(got[0].date).toBe("2026-12-01")
            expect(got.map(item => item.date)).toEqual(got.map(item => item.date).sort().reverse())
            expect(nizmo.sent.some(client => client.sections.CLAIMS?.ok)).toBe(true)
            expect(nizmo.runs[0].failed).toEqual([])
            expect(said.lines.join()).toMatch(/101: only the newest \d+ of 600 alerts/)
        })

        it("claims are never sent in part: too many of them are named, and the rest are sent", async () => {
            only()
            portal = { "101": [{ claims: claims(2_001), letters: { ok: true, items: [{ number: "1", title: "إخطار", date: null, fileReady: true }] } }] }
            expect(await run()).toBe("done")
            expect(nizmo.sent).toMatchObject([{ sections: { CLAIMS: { ok: false, error: "NO_ANSWER" }, LETTERS: { ok: true, items: [{}] } } }])
            expect(said.lines.at(-1)).toBe("Run: 0 sent, 1 not finished")
            expect(said.lines.join()).toContain("2001 claims")
        })

        it("takes no more of one list than Nizmo does", () => {
            expect(MOST_ITEMS).toBe(SENT_MAX)
        })
    })

    it("with no clients tells Nizmo nothing", async () => {
        for (const { taxNumber } of vault.list()) vault.remove(taxNumber)
        expect(await run()).toBe("empty")
        expect(nizmo.state.requests).toBe(0)
    })

    it("stopped with the service, it doesn't blame the client being read", async () => {
        const stop = new AbortController()
        const outcome = await run({ signal: stop.signal, reader: { ...reader, async read() { stop.abort(); throw new PortalProblem("NO_ANSWER", "closed") } } })
        expect(outcome).toBe("later")
        expect(nizmo.state.requests).toBe(0)
        expect(said.lines).toEqual([])
    })
})

describe("every day at 8:00", () => {
    const NEVER = () => false
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
    it("is due from 8:00 until it's run that day", () => {
        expect(isDue(at(24, 7, 59), "2026-12-23")).toBe(false)
        expect(isDue(at(24, 8), "2026-12-23")).toBe(true)
        // Off at 8:00, on at 15:00.
        expect(isDue(at(24, 15), "2026-12-23")).toBe(true)
        expect(isDue(at(24, 15), "2026-12-24")).toBe(false)
        expect(isDue(at(24, 9), null)).toBe(true)
        // By hand before 8:00: it counts for the day before, and the morning's run still comes.
        expect(turnOf(at(24, 5))).toBe("2026-12-23")
        expect(turnOf(at(24, 8))).toBe("2026-12-24")
    })

    /** Three days of the service, minute by minute, on a clock of its own. */
    async function live(from: Date, minutes: number, outcomes: ("done" | "later" | "stopped" | "empty")[] = [], unfinished = NEVER) {
        let clock = +from, last: string | null = null, open = unfinished()
        const stop = new AbortController(), runs: string[] = [], said = log()
        await daily({
            now: () => new Date(clock), lastRunDay: () => last, signal: stop.signal, log: said, unfinished: () => open,
            wait: async () => { clock += 60_000; if (clock >= +from + minutes * 60_000) stop.abort() },
            run: async () => {
                const now = new Date(clock)
                runs.push(`${now.getDate()} ${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`)
                const outcome = outcomes.shift() ?? "done"
                if (outcome === "done") last = turnOf(now)
                open = outcome === "later" || outcome === "stopped"
                return outcome
            },
        })
        return { runs, said: said.lines }
    }
    it("runs once each day, and once on where it was off", async () => {
        expect((await live(at(24, 15, 20), 2 * 1440)).runs).toEqual(["24 15:20", "25 8:00", "26 8:00"])
    })
    it("goes on half an hour after a run the connection stopped, five times at most", async () => {
        expect((await live(at(24, 6), 1440, ["later"])).runs).toEqual(["24 8:00", "24 8:30"])
        expect((await live(at(24, 6), 1440, Array(5).fill("later"))).runs).toHaveLength(5)
    })
    it("one that was stopped goes on at once, whatever the hour, and the morning's still comes", async () => {
        expect((await live(at(24, 2), 1440, ["later"], () => true)).runs).toEqual(["24 2:00", "24 2:30", "24 8:00"])
        // The night's tries don't take the morning's.
        expect((await live(at(24, 2), 12 * 60, Array(5).fill("later"), () => true)).runs.slice(4)).toEqual(["24 4:00", "24 8:00"])
    })
    it("waits for the next day where somebody has to do something first", async () => {
        expect((await live(at(24, 6), 2 * 1440, ["stopped"])).runs).toEqual(["24 8:00", "25 8:00"])
    })
    it("starts as soon as there are clients, and says once that there are none", async () => {
        const { runs, said } = await live(at(24, 8), 5, ["empty", "empty"])
        expect(runs).toEqual(["24 8:00", "24 8:01", "24 8:02"])
        expect(said).toHaveLength(1)
    })
})

describe("what's kept", () => {
    it("is read back; a file cut short is a computer to pair again", () => {
        const path = join(mkdtempSync(join(tmpdir(), "tax-state-")), "state.json")
        expect(loadState(path)).toEqual({ server: null, token: null, lastRunDay: null, shared: null })
        for (const shared of [null, false, "D:\\SadekSapExtractor"] as const) {
            const state = { server: "https://nizmo.vercel.app", token: "t", lastRunDay: "2026-12-24", shared }
            saveState(path, state)
            expect(loadState(path)).toEqual(state)
        }
        writeFileSync(path, "{\"serv")
        expect(loadState(path).token).toBeNull()
    })
})

describe("Nizmo's address", () => {
    it("is taken over HTTPS alone", () => {
        expect(["https://nizmo.vercel.app/", "nizmo.vercel.app", "https://nizmo.vercel.app/dashboard/settings"].map(serverOf)).toEqual(Array(3).fill("https://nizmo.vercel.app"))
        expect(serverOf("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000")
        expect(["http://nizmo.vercel.app", "ftp://nizmo.vercel.app", "https://a:b@nizmo.vercel.app", "K7QD 2MXP", ""].map(serverOf)).toEqual(Array(5).fill(null))
    })
})
