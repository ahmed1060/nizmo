import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { NizmoApi, serverOf } from "../src/api"
import { PortalProblem, type ClientRead } from "../src/portal"
import { newProgress, runOnce, type Reader } from "../src/run"
import { daily, isDue, localDay, runDay } from "../src/schedule"
import type { PortalError } from "../src/sections"
import { loadState, saveState } from "../src/state"
import { Vault, type Login } from "../src/vault"
import { fakeNizmo } from "./fake-nizmo"
import { standInProtector } from "./stand-ins"

/** A run, and when there is one (TAX_SERVER_BUILD_PLAN.md, Task 9). Made-up clients. */

const NOW = new Date("2026-12-24T05:00:03Z")
const empty = { ok: true as const, items: [] }
const read = (login: Login, over: Partial<ClientRead["sections"]> = {}): ClientRead => ({ taxNumber: login.taxNumber, name: `Client ${login.taxNumber}`, sections: { claims: empty, letters: empty, alerts: empty, bell: empty, ...over } })
const log = () => {
    const lines: string[] = []
    const add = (line: string) => { lines.push(line) }
    return { lines, info: add, warn: add, error: add }
}

describe("a run", () => {
    let nizmo: Awaited<ReturnType<typeof fakeNizmo>>, vault: Vault, said: ReturnType<typeof log>, tried: string[]
    /** What the portal does for a client, in order; then it's read. */
    let portal: Record<string, (PortalError | Partial<ClientRead["sections"]>)[]>
    beforeEach(async () => {
        nizmo = await fakeNizmo()
        vault = new Vault(mkdtempSync(join(tmpdir(), "tax-run-")), standInProtector)
        vault.set(["101", "102", "103"].map(taxNumber => ({ taxNumber, username: `u${taxNumber}`, password: `pw-${taxNumber}` })))
        said = log(); tried = []; portal = {}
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
    const progress = () => newProgress(NOW)
    const run = (over: Partial<Parameters<typeof runOnce>[0]> = {}) => runOnce({ vault, api: new NizmoApi(nizmo.url, nizmo.state.token, [1, 1]), reader, log: said, progress: progress(), ...over })

    it("sends each client, then its end, all under one run and Egypt's day", async () => {
        expect(await run()).toBe("done")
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

    it("the connection lost for longer, it goes on from where it was, as the same run", async () => {
        nizmo.state.answers = [{ status: 200 }, { status: 500 }, { status: 429 }, { status: 0 }]
        const same = progress()
        expect(await run({ progress: same })).toBe("later")
        expect(nizmo.runs).toEqual([])
        expect(await run({ progress: same })).toBe("done")
        expect(tried).toEqual(["101", "102", "102", "103"])
        expect(nizmo.runs[0].runId).toBe(same.runId)
    })

    it("stops where Nizmo doesn't know this computer, or takes the Bookmark, and says what to do", async () => {
        for (const [answer, words] of [[{ status: 401 }, /Pair it again/], [{ status: 409, code: "TAX_SERVER_REVOKED" }, /Pair it again/], [{ status: 409, code: "TAX_FROM_BOOKMARK" }, /Choose Office server/], [{ status: 403, code: "COMPANY_BANNED" }, /refused this computer/]] as const) {
            tried = []
            nizmo.state.answers = [answer]
            expect(await run()).toBe("stopped")
            expect(tried).toEqual(["101"])
            expect(said.lines.at(-1)).toMatch(words)
        }
    })

    it("one client Nizmo won't take leaves the others to be sent", async () => {
        nizmo.state.answers = [{ status: 400, code: "TOO_MANY_ITEMS" }]
        expect(await run()).toBe("done")
        expect(nizmo.sent).toHaveLength(2)
        expect(nizmo.runs[0].failed).toMatchObject([{ taxNumber: "101", error: "NO_ANSWER" }])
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

describe("every day at 7:00", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
    it("is due from 7:00 until it's run that day", () => {
        expect(isDue(at(24, 6, 59), "2026-12-23")).toBe(false)
        expect(isDue(at(24, 7), "2026-12-23")).toBe(true)
        // Off at 7:00, on at 15:00.
        expect(isDue(at(24, 15), "2026-12-23")).toBe(true)
        expect(isDue(at(24, 15), "2026-12-24")).toBe(false)
        expect(isDue(at(24, 9), null)).toBe(true)
        // By hand before 7:00: the morning's run still comes.
        expect(runDay(at(24, 5))).toBeNull()
    })

    /** Three days of the service, minute by minute, on a clock of its own. */
    async function live(from: Date, minutes: number, outcomes: ("done" | "later" | "stopped" | "empty")[] = []) {
        let clock = +from, last: string | null = null
        const stop = new AbortController(), runs: string[] = [], said = log()
        await daily({
            now: () => new Date(clock), lastRunDay: () => last, signal: stop.signal, log: said,
            wait: async () => { clock += 60_000; if (clock >= +from + minutes * 60_000) stop.abort() },
            run: async first => {
                const now = new Date(clock)
                runs.push(`${now.getDate()} ${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}${first ? "" : " again"}`)
                const outcome = outcomes.shift() ?? "done"
                if (outcome === "done") last = localDay(now)
                return outcome
            },
        })
        return { runs, said: said.lines }
    }
    it("runs once each day, and once on where it was off", async () => {
        expect((await live(at(24, 15, 20), 2 * 1440)).runs).toEqual(["24 15:20", "25 7:00", "26 7:00"])
    })
    it("goes on half an hour after a run the connection stopped, five times at most", async () => {
        expect((await live(at(24, 6), 1440, ["later"])).runs).toEqual(["24 7:00", "24 7:30 again"])
        expect((await live(at(24, 6), 1440, Array(5).fill("later"))).runs).toHaveLength(5)
    })
    it("waits for the next day where somebody has to do something first", async () => {
        expect((await live(at(24, 6), 2 * 1440, ["stopped"])).runs).toEqual(["24 7:00", "25 7:00"])
    })
    it("starts as soon as there are clients, and says once that there are none", async () => {
        const { runs, said } = await live(at(24, 7), 5, ["empty", "empty"])
        expect(runs).toEqual(["24 7:00", "24 7:01", "24 7:02"])
        expect(said).toHaveLength(1)
    })
})

describe("what's kept", () => {
    it("is read back; a file cut short is a computer to pair again", () => {
        const path = join(mkdtempSync(join(tmpdir(), "tax-state-")), "state.json")
        expect(loadState(path)).toEqual({ server: null, token: null, lastRunDay: null })
        const state = { server: "https://nizmo.vercel.app", token: "t", lastRunDay: "2026-12-24" }
        saveState(path, state)
        expect(loadState(path)).toEqual(state)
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
