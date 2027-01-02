import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SyncAgent, agreedLog, doubtAbout, newRecords, firstOfMonthIn, type Logger, type DeviceAccess } from "../src/sync"
import { parseConfig, type AgentConfig } from "../src/config"
import { emptyState, loadState, type AgentState } from "../src/state"
import { withDevice } from "../src/zk/client"
import { CMD } from "../src/zk/protocol"
import { FakeZkDevice } from "./fake-zk-device"
import { FakeServer } from "./fake-server"

/**
 * One round of the agent against a simulated terminal and a stand-in for the
 * website. What matters most: no punch is lost — not when the network drops,
 * not when the server refuses for now, not when the agent restarts — and
 * none is sent twice to no purpose.
 */

const quiet = (): Logger & { lines: string[] } => {
    const lines: string[] = []
    return { lines, info: m => lines.push(`info ${m}`), warn: m => lines.push(`warn ${m}`), error: m => lines.push(`error ${m}`) }
}

describe("which records are new", () => {
    const r = (n: number) => ({ uid: n, userNumber: String(n), at: `2026-10-01T09:00:${String(n).padStart(2, "0")}`, status: 1, punch: 0 })
    it("are those past the cursor, while the log starts as remembered", () => {
        const log = [r(1), r(2), r(3)]
        const first = newRecords(log, { count: 0, lastKey: null })
        expect(first.fresh).toEqual(log)
        expect(newRecords([...log, r(4)], first.cursor).fresh).toEqual([r(4)])
        expect(newRecords(log, first.cursor).fresh).toEqual([])
    })
    it("are all of them, once the log has been cleared or rewritten at the terminal", () => {
        const { cursor } = newRecords([r(1), r(2), r(3)], { count: 0, lastKey: null })
        expect(newRecords([r(4)], cursor).fresh).toEqual([r(4)])
        expect(newRecords([r(9), r(8), r(7)], cursor).fresh).toEqual([r(9), r(8), r(7)])
    })
})

describe("whether a read of a log is taken at its word (§17.15)", () => {
    const r = (n: number, over = {}) => ({ uid: n, userNumber: String(n), at: `2026-10-01T09:00:${String(n).padStart(2, "0")}`, status: 1, punch: 0, ...over })
    const clock = "2026-10-01T09:30:00"
    const { cursor } = newRecords([r(1), r(2)], { count: 0, lastKey: null })
    const doubt = (records: ReturnType<typeof r>[], odd: string[] = []) => doubtAbout({ records, odd }, cursor, clock)

    it("is where it reads on, with new records a terminal writes", () => {
        expect(doubt([r(1), r(2)])).toBeNull()
        expect(doubt([r(1), r(2), r(3)])).toBeNull()
        // Nothing new to take, whatever is odd about it.
        expect(doubt([r(1), r(2)], ["short"])).toBeNull()
        // An empty terminal, read for the first time.
        expect(doubtAbout({ records: [], odd: [] }, { count: 0, lastKey: null }, clock)).toBeNull()
    })
    it("isn't where it doesn't read on, is the first, doesn't add up, or has a record no terminal writes", () => {
        expect(doubt([r(2), r(3)])).toContain("doesn't read on")
        expect(doubt([])).toContain("doesn't read on")
        expect(doubtAbout({ records: [r(1)], odd: [] }, { count: 0, lastKey: null }, clock)).toContain("first read")
        expect(doubt([r(1), r(2), r(3)], ["2 bytes for the 3 asked for at 0"])).toBe("2 bytes for the 3 asked for at 0")
        for (const over of [{ userNumber: "" }, { userNumber: "7\u0001" }, { at: "2026-02-30T09:00:00" }, { at: "2026-10-02T00:00:01" }]) expect(doubt([r(1), r(2), r(3, over)])).toBe("1 damaged record(s)")
        // Scanned as the log was read: later than the clock, on its day.
        expect(doubt([r(1), r(2), r(3, { at: "2026-10-01T09:30:05" })])).toBeNull()
    })
    it("is borne out by a read that gives the same, and any scan made since", () => {
        expect(agreedLog([r(1), r(2)], [r(1), r(2), r(3)])).toEqual([r(1), r(2), r(3)])
        expect(agreedLog([r(1), r(2), r(3)], [r(1), r(2)])).toEqual([r(1), r(2), r(3)])
        expect(agreedLog([], [])).toEqual([])
        expect(agreedLog([r(1), r(2)], [r(1), r(3)])).toBeNull()
        expect(agreedLog([], [r(1)])).toBeNull()
        expect(agreedLog([r(1)], Array.from({ length: 200 }, () => r(1)))).toBeNull()
    })
})

describe("a round of the agent", () => {
    let device: FakeZkDevice, server: FakeServer, dir: string, config: AgentConfig, state: AgentState, log: ReturnType<typeof quiet>
    const statePath = () => join(dir, "state.json")
    const agent = (access: DeviceAccess = withDevice) => new SyncAgent(config, state, statePath(), log, access)
    const at = (day: string, time: string) => `${day}T${time}`
    const today = firstOfMonthIn("Africa/Cairo").slice(0, 8) + "02"

    beforeEach(async () => {
        device = new FakeZkDevice({ serialNumber: "ZK-A1" })
        server = new FakeServer()
        const port = await device.start()
        await server.start()
        dir = mkdtempSync(join(tmpdir(), "agent-"))
        config = parseConfig({ server: server.url, devices: [{ host: "127.0.0.1", port, name: "Front door" }] })
        state = emptyState()
        log = quiet()
    })
    afterEach(async () => {
        await device.stop()
        await server.stop()
    })

    it("enrols once with the code it was given, and starts from this month", async () => {
        await expect(agent().enrol("WRONG-CODE")).rejects.toThrow("ENROLMENT_CODE_INVALID")
        const enrolled = await agent().enrol("K7QD-2MXP")
        expect(enrolled.company).toBe("Sweep Co")
        const saved = loadState(statePath())
        expect(saved).toMatchObject({ token: "mka_1", company: "Sweep Co", timeZone: "Africa/Cairo", sendFrom: firstOfMonthIn("Africa/Cairo"), needsEnrolment: false })
    })

    it("starts from the company's month by the server's clock, not this PC's (review on #18)", async () => {
        // 23:30 on 30 November in UTC is already 1 December in Cairo.
        server.serverDate = new Date("2026-11-30T23:30:00Z")
        await agent().enrol("K7QD-2MXP")
        expect(loadState(statePath()).sendFrom).toBe("2026-12-01")
    })

    it("reads the terminal, reports it, and delivers its new punches — then only what is newer", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", at(today, "09:05:00"))
        device.scan("8", at(today, "09:07:00"))
        const first = await agent().round()
        expect(first).toMatchObject({ read: 2, queued: 2, delivered: 2, duplicates: 0, refused: 0, stopped: null })
        // Its protocol said, for Nizmo to keep (PR 301, PR 302).
        expect(server.heartbeats[0].devices[0]).toMatchObject({ serialNumber: "ZK-A1", name: "Front door", model: "Simulated K40", protocol: "ZKTECO", reachable: true, recordCount: 2, recordCapacity: 100000 })
        expect(server.heartbeats[0]).toMatchObject({ agentVersion: expect.any(String), queueDepth: 2 })

        expect(await agent().round()).toMatchObject({ read: 2, queued: 0, delivered: 0 })
        device.scan("7", at(today, "17:01:00"))
        expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
        expect([...server.stored.values()].map(p => [p.userNumber, p.at])).toEqual([["7", at(today, "09:05:00")], ["8", at(today, "09:07:00")], ["7", at(today, "17:01:00")]])
        expect(loadState(statePath()).queue).toEqual([])
    })

    it("sends nothing from before the month it was enrolled", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", "2025-01-15T09:00:00")
        device.scan("7", at(today, "09:00:00"))
        expect(await agent().round()).toMatchObject({ read: 2, queued: 1, delivered: 1 })
    })

    it("sends the older records once the start is moved earlier (review on #18)", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", "2025-01-15T09:00:00")
        device.scan("7", at(today, "09:00:00"))
        expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
        config = { ...config, sendFrom: "2025-01-01" }
        expect(await agent().round()).toMatchObject({ queued: 2, delivered: 1, duplicates: 1 })
        expect([...server.stored.values()].map(p => p.at)).toContain("2025-01-15T09:00:00")
        // And not again on the next round.
        expect(await agent().round()).toMatchObject({ queued: 0 })
    })

    it("reads each log again once, from a folder an older agent kept, whose start may have moved (review on #62)", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", "2025-01-15T09:00:00")
        device.scan("7", at(today, "09:00:00"))
        expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
        // As an agent before readFrom left it, with the start moved earlier at the upgrade.
        delete state.readFrom
        config = { ...config, sendFrom: "2025-01-01" }
        expect(await agent().round()).toMatchObject({ queued: 2, delivered: 1, duplicates: 1 })
        expect([...server.stored.values()].map(p => p.at)).toContain("2025-01-15T09:00:00")
        expect(await agent().round()).toMatchObject({ queued: 0 })
    })

    it("keeps every punch when the server cannot be reached, and delivers them later", async () => {
        await agent().enrol("K7QD-2MXP")
        for (let i = 0; i < 3; i++) device.scan(String(i), at(today, `09:0${i}:00`))
        server.failPunches = { times: 1, status: 503 }
        expect(await agent().round()).toMatchObject({ queued: 3, delivered: 0, stopped: "NETWORK" })
        // A restart in between: a new agent from what is on disk.
        state = loadState(statePath())
        expect(state.queue).toHaveLength(3)
        expect(await agent().round()).toMatchObject({ queued: 0, delivered: 3, stopped: null })
        expect(server.stored.size).toBe(3)
    })

    it("delivers a large backlog in batches, and counts a resent batch as duplicates", async () => {
        await agent().enrol("K7QD-2MXP")
        const clock = (i: number) => { const s = 8 * 3600 + i * 7; return [s / 3600, (s / 60) % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, "0")).join(":") }
        for (let i = 0; i < 1200; i++) device.scan(String(i % 40), at(today, clock(i)))
        expect(await agent().round()).toMatchObject({ queued: 1200, delivered: 1200 })
        expect(server.batches).toEqual([500, 500, 200])
        // The terminal's log cleared by hand and refilled with the same scans: sent again, stored once.
        state.devices[Object.keys(state.devices)[0]].cursor = { count: 5, lastKey: "nobody|never" }
        expect(await agent().round()).toMatchObject({ queued: 1200, delivered: 0, duplicates: 1200 })
    })

    it("drops a punch refused for good with a warning, and keeps one refused for now", async () => {
        await agent().enrol("K7QD-2MXP")
        server.lockedBefore = at(today, "09:00:00")
        device.scan("7", at(today, "08:00:00"))
        device.scan("7", at(today, "10:00:00"))
        expect(await agent().round()).toMatchObject({ delivered: 1, refused: 1 })
        expect(log.lines.some(l => l.includes("MONTH_LOCKED"))).toBe(true)
        expect(state.queue).toEqual([])

        // A terminal the server has not yet heard of: kept, delivered once it is reported.
        server.devices.clear()
        const queuedOnly: DeviceAccess = async () => { throw new Error("unplugged") }
        state.queue.push({ serialNumber: "ZK-NEW", userNumber: "9", at: at(today, "11:00:00") })
        expect(await agent(queuedOnly).round()).toMatchObject({ delivered: 0, refused: 0 })
        expect(state.queue).toHaveLength(1)
        server.devices.set("ZK-NEW", { state: "ACTIVE", mode: "ANY" })
        expect(await agent(queuedOnly).round()).toMatchObject({ delivered: 1 })
        expect(state.queue).toEqual([])
    })

    // 31 December 2026: a record with no employee number had its whole batch refused, every round, and nothing behind it was sent.
    it("delivers every scan around a record with no employee number, and drops that one, which Nizmo lists (§17.15)", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", at(today, "09:00:00"))
        device.scan("", at(today, "09:01:00"))
        device.scan("8", at(today, "09:02:00"))
        expect(await agent().round()).toMatchObject({ queued: 3, delivered: 2, refused: 1, stopped: null })
        expect([...server.stored.values()].map(p => p.userNumber)).toEqual(["7", "8"])
        expect(loadState(statePath()).queue).toEqual([])
        // Later scans go on arriving past it.
        device.scan("7", at(today, "17:00:00"))
        expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1, stopped: null })
        expect(state.queue).toEqual([])
    })

    it("gets past more damaged records than a batch holds (PR 686)", async () => {
        await agent().enrol("K7QD-2MXP")
        const minute = (i: number) => `${String(8 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00`
        for (let i = 0; i < 700; i++) device.scan("", at(today, minute(i)))
        device.scan("7", at(today, "21:00:00"))
        for (let round = 0; round < 2; round++) await agent().round()
        expect(server.stored.size).toBe(1)
        expect(state.queue).toEqual([])
        device.scan("8", at(today, "21:05:00"))
        expect(await agent().round()).toMatchObject({ delivered: 1, stopped: null })
        expect(state.queue).toEqual([])
    })

    describe("a terminal that answers a read with its log out of step, as the office's did on 31 December 2026 (§17.15)", () => {
        /** The log without 12 of its bytes, from the first record on, and its total right. */
        const slipped = (log: Buffer) => Buffer.concat([log.subarray(0, 4), log.subarray(16)])
        const scans = (n: number) => { for (let i = 0; i < n; i++) device.scan(String(40 + i % 50), at(today, `${String(8 + Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`), i + 1) }
        const reads = () => device.state.log.filter(c => c === CMD.PREPARE_BUFFER).length
        beforeEach(async () => {
            device.state.clock = at(today, "23:00:00")
            config = { ...config, sendFrom: "2001-01-01" }
            await agent().enrol("K7QD-2MXP")
            scans(2000)
            await agent().round()
            expect(server.stored.size).toBe(2000)
            device.state.log = []
        })

        it("reads it again and sends only what is new, where it queued thousands that were no one's", async () => {
            device.scan("41", at(today, "17:00:00"), 2001)
            device.state.misreads = [slipped]
            expect(await agent().round()).toMatchObject({ read: 2001, queued: 1, delivered: 1, duplicates: 0, refused: 0, unreachable: [] })
            expect(server.stored.size).toBe(2001)
            expect(reads()).toBe(2)
            expect(log.lines.filter(l => l.includes("wasn't used"))).toHaveLength(1)
            // And goes on from there, reading it once a round.
            device.scan("42", at(today, "17:05:00"), 2002)
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
            expect(reads()).toBe(3)
        })

        it("does as well when it's a chunk of it that came short", async () => {
            device.scan("41", at(today, "17:00:00"), 2001)
            device.state.cutNextChunk = 12
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1, refused: 0 })
        })

        it("queues nothing and stays where it was when no two reads agree, says so, and is right the next round", async () => {
            device.scan("41", at(today, "17:00:00"), 2001)
            const cursor = structuredClone(Object.values(state.devices)[0].cursor)
            device.state.misreads = [12, 16, 20].map(n => log => Buffer.concat([log.subarray(0, 4), log.subarray(4 + n)]))
            expect(await agent().round()).toMatchObject({ queued: 0, delivered: 0, unreachable: [expect.any(String)] })
            expect(server.heartbeats.at(-1).devices[0]).toMatchObject({ serialNumber: "ZK-A1", reachable: false, error: expect.stringContaining("ZK_LOG_UNSTEADY") })
            expect(state.queue).toEqual([])
            expect(Object.values(state.devices)[0].cursor).toEqual(cursor)
            expect(reads()).toBe(3)
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1, unreachable: [] })
        })

        it("still sends a record that is damaged in the terminal's own memory, for Nizmo to list", async () => {
            device.scan("", at(today, "17:00:00"), 2001)
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 0, refused: 1, unreachable: [] })
            expect(reads()).toBe(2)
            expect(log.lines.some(l => l.includes("wasn't used"))).toBe(false)
            expect(await agent().round()).toMatchObject({ queued: 0, refused: 0 })
            expect(reads()).toBe(3)
        })

        it("still sends the whole of a log cleared and begun again at the terminal", async () => {
            device.state.records = []
            device.scan("41", at(today, "18:00:00"), 1)
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
            expect(reads()).toBe(2)
        })

        it("is never cleared on a read that doesn't add up, which could hide a scan not sent yet", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 2001
            // The round's own read is right; the one before the clear leaves out the scan made since.
            let calls = 0
            const busy: DeviceAccess = (options, work) => {
                if (++calls === 2) {
                    device.scan("41", at(today, "17:00:00"), 2001)
                    device.state.misreads = [log => log.subarray(0, log.length - 40)]
                }
                return withDevice(options, work)
            }
            expect(await agent(busy).round()).toMatchObject({ cleared: [] })
            expect(device.state.records).toHaveLength(2001)
            expect(log.lines.some(l => l.includes("wasn't cleared") && l.includes("of a log of"))).toBe(true)
            expect(await agent().round()).toMatchObject({ delivered: 1, cleared: [expect.any(String)] })
        })
    })

    it("stops, and says so, once the server no longer accepts its token", async () => {
        await agent().enrol("K7QD-2MXP")
        server.tokens.clear()
        device.scan("7", at(today, "09:00:00"))
        expect(await agent().round()).toMatchObject({ stopped: "REENROL", queued: 1 })
        expect(loadState(statePath())).toMatchObject({ needsEnrolment: true, queue: [{ userNumber: "7" }] })
        // Nothing more is attempted until it is enrolled again.
        expect((await agent().round()).stopped).toBe("REENROL")
        expect(log.lines.filter(l => l.startsWith("error")).length).toBe(2)
    })

    it("rotates its token when asked, and keeps working with the new one", async () => {
        await agent().enrol("K7QD-2MXP")
        server.rotateNext = true
        await agent().round()
        expect(state.token).toBe("mka_2")
        device.scan("7", at(today, "09:00:00"))
        expect(await agent().round()).toMatchObject({ delivered: 1, stopped: null })
        expect(server.tokens).toEqual(new Set(["mka_2"]))
    })

    // Codex on PR 302: a log too long to push in one go threw after the cursor had passed it, and was never sent.
    it("queues a very long log whole before moving past it, and keeps both when the server can't be reached", async () => {
        await agent().enrol("K7QD-2MXP")
        const records = Array.from({ length: 250_000 }, (_, i) => ({ uid: i + 1, userNumber: String(i % 500), at: at(today, `${String(8 + Math.floor(i / 36_000)).padStart(2, "0")}:${String(Math.floor(i / 600) % 60).padStart(2, "0")}:${String(Math.floor(i / 10) % 60).padStart(2, "0")}`), status: 1, punch: 0 }))
        const big: DeviceAccess = async (_options, work) => work({
            info: async () => ({ serialNumber: "ZK-BIG", name: null, firmware: null, clock: at(today, "12:00:00"), users: 500, records: records.length, recordsCapacity: 500_000 }),
            attendance: async () => ({ records, odd: [] }),
            enable: async () => {},
        } as never)
        server.failPunches = { times: 1, status: 503 }
        expect(await agent(big).round()).toMatchObject({ read: 250_000, queued: 250_000, unreachable: [], stopped: "NETWORK" })
        const saved = loadState(statePath())
        expect(saved.queue).toHaveLength(250_000)
        expect(Object.values(saved.devices)[0].cursor.count).toBe(250_000)
    }, 60_000)

    it("cuts what a terminal says about itself to what the server takes (review on #18)", async () => {
        device.state.name = "M".repeat(120)
        device.state.firmware = "F".repeat(120)
        await agent().enrol("K7QD-2MXP")
        await agent().round()
        expect(server.heartbeats[0].devices[0].model).toHaveLength(80)
        expect(server.heartbeats[0].devices[0].firmware).toHaveLength(80)
    })

    it("reports a terminal it cannot reach, by the serial number it last had", async () => {
        await agent().enrol("K7QD-2MXP")
        await agent().round()
        await device.stop()
        expect((await agent().round()).unreachable).toHaveLength(1)
        expect(server.heartbeats.at(-1).devices[0]).toMatchObject({ serialNumber: "ZK-A1", protocol: "ZKTECO", reachable: false, error: expect.stringMatching(/ZK_/) })
        await device.start().catch(() => {})
    })

    it("reads a different terminal at the same address from the start of its log", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", at(today, "09:00:00"))
        await agent().round()
        device.state.serialNumber = "ZK-B2"
        expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1 })
        expect(log.lines.some(l => l.includes("is now terminal ZK-B2"))).toBe(true)
    })

    it("writes its state so that a crash leaves a whole file", async () => {
        await agent().enrol("K7QD-2MXP")
        device.scan("7", at(today, "09:00:00"))
        await agent().round()
        const onDisk = JSON.parse(readFileSync(statePath(), "utf8"))
        expect(onDisk.queue).toEqual([])
        expect(Object.values(onDisk.devices)[0]).toMatchObject({ serialNumber: "ZK-A1", cursor: { count: 1 } })
    })

    describe("a terminal set to connect straight to Nizmo (PR 290)", () => {
        /** How many times the terminal's log, or anything as large, has been asked for. */
        const logReads = () => device.state.log.filter(c => c === CMD.PREPARE_BUFFER).length
        const remembered = () => loadState(statePath()).devices[Object.keys(state.devices)[0]]
        const direct = () => server.devices.set("ZK-A1", { state: "DIRECT", mode: "ANY" })

        it("sends what it has already read, then reads no more of its log, and still names it in each heartbeat", async () => {
            await agent().enrol("K7QD-2MXP")
            device.scan("7", at(today, "09:00:00"))
            direct()
            // The round it hears: what it read before the heartbeat is still sent, and taken.
            expect(await agent().round()).toMatchObject({ read: 1, queued: 1, delivered: 1, refused: 0 })
            expect(remembered()).toMatchObject({ direct: true, cursor: { count: 1 } })
            expect(log.lines.filter(l => l.includes("straight to Nizmo"))).toHaveLength(1)

            // From then on the log is the terminal's own to send.
            const before = logReads()
            device.scan("7", at(today, "17:00:00"))
            expect(await agent().round()).toMatchObject({ read: 0, queued: 0, delivered: 0, unreachable: [], stopped: null })
            expect(await agent().round()).toMatchObject({ read: 0, queued: 0 })
            expect(logReads()).toBe(before)
            expect(server.stored.size).toBe(1)
            expect(remembered().cursor.count).toBe(1)
            // Still named, as it is, so that the agent hears when it is set back.
            expect(server.heartbeats.at(-1).devices).toEqual([expect.objectContaining({ serialNumber: "ZK-A1", reachable: true, recordCount: 2 })])
            // Said once, not every round.
            expect(log.lines.filter(l => l.includes("straight to Nizmo"))).toHaveLength(1)
        })

        it("reads on from where it stopped once the terminal is set back to this agent", async () => {
            await agent().enrol("K7QD-2MXP")
            device.scan("7", at(today, "09:00:00"))
            direct()
            await agent().round()
            device.scan("7", at(today, "13:00:00"))
            device.scan("7", at(today, "17:00:00"))
            await agent().round()
            // After a restart too: what it was told is on disk.
            state = loadState(statePath())
            await agent().round()
            expect(server.stored.size).toBe(1)

            server.devices.set("ZK-A1", { state: "ACTIVE", mode: "ANY" })
            // The round it hears, the terminal has already been passed over; the next reads it.
            expect(await agent().round()).toMatchObject({ queued: 0 })
            expect(remembered().direct).toBe(false)
            expect(log.lines.some(l => l.includes("set back to this agent"))).toBe(true)
            expect(await agent().round()).toMatchObject({ read: 3, queued: 2, delivered: 2 })
            expect([...server.stored.values()].map(p => p.at.slice(11))).toEqual(["09:00:00", "13:00:00", "17:00:00"])
        })

        it("is still left alone once it is retired, until it is this agent's again", async () => {
            await agent().enrol("K7QD-2MXP")
            direct()
            await agent().round()
            const before = logReads()
            server.devices.set("ZK-A1", { state: "RETIRED", mode: "ANY" })
            device.scan("7", at(today, "09:00:00"))
            expect(await agent().round()).toMatchObject({ queued: 0, refused: 0 })
            expect(logReads()).toBe(before)
            expect(remembered().direct).toBe(true)
        })

        it("is never cleared, however full", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            direct()
            expect(await agent().round()).toMatchObject({ delivered: 9, cleared: [] })
            expect((await agent().round()).cleared).toEqual([])
            expect(device.state.records).toHaveLength(9)
            expect(device.state.disabled).toBe(false)
            expect(device.state.log).not.toContain(CMD.CLEAR_ATTLOG)
        })

        it("is switched back on after an interrupted clear, all the same", async () => {
            await agent().enrol("K7QD-2MXP")
            direct()
            await agent().round()
            // As a clear cut off before the terminal was enabled again would leave it.
            device.state.disabled = true
            state.devices[Object.keys(state.devices)[0]].mustEnable = true
            await agent().round()
            expect(device.state.disabled).toBe(false)
            expect(remembered().mustEnable).toBe(false)
        })

        it("reads another terminal put at the same address", async () => {
            await agent().enrol("K7QD-2MXP")
            device.scan("7", at(today, "09:00:00"))
            direct()
            await agent().round()
            device.state.serialNumber = "ZK-B2"
            device.scan("8", at(today, "10:00:00"))
            expect(await agent().round()).toMatchObject({ read: 2, queued: 2, delivered: 2 })
            expect(remembered()).toMatchObject({ serialNumber: "ZK-B2", direct: false })
            expect(log.lines.some(l => l.includes("is now terminal ZK-B2"))).toBe(true)
        })
    })

    describe("clearing a terminal that is nearly full", () => {
        it("clears it once everything is delivered, with the terminal disabled meanwhile", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            expect(await agent().round()).toMatchObject({ delivered: 9, cleared: [expect.any(String)] })
            expect(device.state.records).toEqual([])
            expect(device.state.disabled).toBe(false)
            // And reads its next scans from the start.
            device.scan("1", at(today, "12:00:00"))
            expect(await agent().round()).toMatchObject({ queued: 1, delivered: 1, cleared: [] })
        })

        it("leaves it alone while anything in it is undelivered, or was scanned since the read", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            server.failPunches = { times: 1, status: 503 }
            expect((await agent().round()).cleared).toEqual([])
            expect(device.state.records).toHaveLength(9)

            // A scan between the round's read and the clear.
            let calls = 0
            const busy: DeviceAccess = (options, work) => {
                if (++calls === 2) device.scan("late", at(today, "09:30:00"))
                return withDevice(options, work)
            }
            expect(await agent(busy).round()).toMatchObject({ delivered: 9, cleared: [] })
            expect(device.state.records).toHaveLength(10)
            expect(device.state.disabled).toBe(false)
            // Next round delivers it, then clears.
            expect(await agent().round()).toMatchObject({ delivered: 1, cleared: [expect.any(String)] })
        })

        it("switches a terminal back on in a later round if the connection is lost before it was (review on #18)", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            device.state.dropNextEnable = true
            await agent().round()
            expect(device.state.records).toEqual([])
            expect(device.state.disabled).toBe(true)
            expect(loadState(statePath()).devices[Object.keys(state.devices)[0]].mustEnable).toBe(true)
            // A restart, then the next round: on again before anything else.
            state = loadState(statePath())
            await agent().round()
            expect(device.state.disabled).toBe(false)
            expect(loadState(statePath()).devices[Object.keys(state.devices)[0]].mustEnable).toBe(false)
            expect(device.scan("7", at(today, "12:00:00"))).toBe(true)
        })

        it("is never done to a terminal retired here or in use by another company (review on #18)", async () => {
            config = { ...config, clearWhenFull: true, clearAtRatio: 0.9 }
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            server.devices.set("ZK-A1", { state: "RETIRED", mode: "ANY" })
            expect(await agent().round()).toMatchObject({ refused: 9, cleared: [] })
            server.devices.set("ZK-A1", { state: "CLAIMED_ELSEWHERE", mode: "ANY" })
            expect((await agent().round()).cleared).toEqual([])
            expect(device.state.records).toHaveLength(9)
        })

        it("is never done unless switched on", async () => {
            device.state.recordsCapacity = 10
            await agent().enrol("K7QD-2MXP")
            for (let i = 0; i < 9; i++) device.scan(String(i), at(today, `09:0${i}:00`))
            expect((await agent().round()).cleared).toEqual([])
            expect(device.state.records).toHaveLength(9)
        })
    })
})

describe("the config file", () => {
    it("fills in sensible defaults", () => {
        expect(parseConfig({ server: "https://app.example.com/", devices: [{ host: "192.168.1.20" }] })).toEqual({
            server: "https://app.example.com", devices: [{ protocol: "zkteco", host: "192.168.1.20", port: 4370, password: 0, name: null }],
            pollSeconds: 60, sendFrom: null, clearWhenFull: false, clearAtRatio: 0.9,
            // None pushes to the agent; it would listen on 8081 for one that did (PR 305).
            pushers: [], listenPort: 8081,
        })
    })

    // PR 302: a Hikvision terminal, read over HTTPS with the user made on it for the agent (ATTENDANCE_PLAN.md §17.4).
    it("names a Hikvision terminal by its protocol, the agent's user and password, over HTTPS on 443 unless it says otherwise", () => {
        const hik = (d: object) => parseConfig({ server: "https://x.co", devices: [{ protocol: "hikvision", host: " 192.168.1.30 ", user: "nizmo-agent", password: "Correct Horse 9", ...d }] }).devices[0]
        expect(hik({})).toEqual({ protocol: "hikvision", host: "192.168.1.30", port: 443, https: true, user: "nizmo-agent", password: "Correct Horse 9", name: null })
        expect(hik({ https: false })).toMatchObject({ port: 80, https: false })
        expect(hik({ port: 8443, name: "Lobby" })).toMatchObject({ port: 8443, https: true, name: "Lobby" })
        // Written as people write it.
        expect(hik({ protocol: "Hikvision" }).protocol).toBe("hikvision")
        expect(parseConfig({ server: "https://x.co", devices: [{ protocol: "ZKTeco", host: "a" }] }).devices[0]).toEqual({ protocol: "zkteco", host: "a", port: 4370, password: 0, name: null })
        // A password kept as typed: spaces and a leading zero are the password's own.
        expect(hik({ password: " 0123 " }).password).toBe(" 0123 ")
    })

    it("refuses a Hikvision terminal missing what it's read with, or with the wrong kind of value, saying which and what to set", () => {
        const refused = (d: object) => () => parseConfig({ server: "https://x.co", devices: [{ host: "a" }, { protocol: "hikvision", host: "b", user: "nizmo-agent", password: "pw", ...d }] })
        expect(refused({ protocol: "suprema" })).toThrow('Terminal 2: "protocol" must be "zkteco" or "hikvision".')
        expect(refused({ user: undefined })).toThrow('Terminal 2 needs a "user"')
        expect(refused({ user: "  " })).toThrow('Terminal 2 needs a "user"')
        expect(refused({ password: undefined })).toThrow('Terminal 2 needs a "password"')
        expect(refused({ password: "" })).toThrow('Terminal 2 needs a "password"')
        // A number loses what a password can hold, such as a leading zero: it goes in quotes.
        expect(refused({ password: 1234 })).toThrow('Terminal 2: "password" must be in quotes')
        expect(refused({ https: "no" })).toThrow('Terminal 2: "https" must be true or false.')
        expect(refused({ port: 0 })).toThrow('Terminal 2: "port" must be a number from 1 to 65535.')
        expect(refused({ name: "x".repeat(81) })).toThrow("80 characters")
        // The same terminal twice, whatever its protocol.
        expect(() => parseConfig({ server: "https://x.co", devices: [{ host: "a", port: 443 }, { protocol: "hikvision", host: "a", user: "u", password: "p" }] })).toThrow("twice")
    })

    it("reads the example an office copies, a Hikvision terminal among its own", () => {
        const example = parseConfig(JSON.parse(readFileSync("agent/agent.example.json", "utf8")))
        expect(example.devices.map(d => d.protocol)).toEqual(["zkteco", "zkteco", "hikvision"])
        expect(example.devices[2]).toMatchObject({ https: true, port: 443, user: expect.any(String), password: expect.any(String) })
    })
    it("refuses what would be unsafe or cannot work, saying what to fix", () => {
        expect(() => parseConfig({ server: "http://app.example.com", devices: [] })).toThrow("https://")
        expect(parseConfig({ server: "http://localhost:3000", devices: [] }).server).toBe("http://localhost:3000")
        expect(() => parseConfig({ server: "https://x.co", devices: [{}] })).toThrow('"host"')
        expect(() => parseConfig({ server: "https://x.co", devices: [{ host: "a" }, { host: "a", port: 4370 }] })).toThrow("twice")
        expect(() => parseConfig({ server: "https://x.co", devices: [], pollSeconds: 5 })).toThrow("pollSeconds")
        expect(() => parseConfig({ server: "https://x.co", devices: [{ host: "a", password: "secret" }] })).toThrow("numeric")
        // Longer than the server takes: refused here rather than failing every heartbeat (review on #18).
        expect(() => parseConfig({ server: "https://x.co", devices: [{ host: "a", name: "x".repeat(81) }] })).toThrow("80 characters")
        expect(parseConfig({ server: "https://x.co", devices: [{ host: "a", name: "x".repeat(80) }] }).devices[0].name).toHaveLength(80)
    })
})
