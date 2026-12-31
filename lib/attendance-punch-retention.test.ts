import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Deleting old raw punches (ATTENDANCE_PLAN.md §15): what the nightly job
 * takes and what it leaves, against tables kept in memory and matched as the
 * database would, and what the engine no longer works out once they're gone.
 */

type Row = Record<string, any>
const state = vi.hoisted(() => {
    const db = { company: [] as Row[], attendancePunch: [] as Row[], attendanceDay: [] as Row[], payrollRun: [] as Row[], auditLog: [] as Row[] } as Record<string, Row[]>
    const reads: string[] = []
    const value = (v: any) => (v instanceof Date ? v.getTime() : v)
    const holds = (field: any, want: any): boolean => {
        if (want === null || typeof want !== "object" || want instanceof Date) return value(field ?? null) === value(want)
        return Object.entries(want).every(([op, v]: [string, any]) => {
            if (op === "in") return v.some((x: any) => value(x) === value(field))
            if (op === "not") return !holds(field, v)
            if (field === null || field === undefined) return false
            if (op === "lt") return value(field) < value(v)
            if (op === "lte") return value(field) <= value(v)
            if (op === "gt") return value(field) > value(v)
            if (op === "gte") return value(field) >= value(v)
            throw new Error(`not matched here: ${op}`)
        })
    }
    const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => {
        if (key === "AND") return want.every((w: Row) => matches(row, w))
        if (key === "OR") return want.some((w: Row) => matches(row, w))
        if (key === "attendancePunches") return db.attendancePunch.some(p => p.companyId === row.id && matches(p, want.some))
        return holds(row[key], want)
    })
    const find = (name: string, { where, orderBy, take }: Row = {}) => {
        reads.push(name)
        const rows = db[name].filter(r => matches(r, where))
        for (const by of [orderBy ?? []].flat().reverse()) {
            const [key, way] = Object.entries(by)[0]
            rows.sort((a, b) => (value(a[key]) < value(b[key]) ? -1 : value(a[key]) > value(b[key]) ? 1 : 0) * (way === "desc" ? -1 : 1))
        }
        return rows.slice(0, take)
    }
    const table = (name: string) => ({
        findMany: async (q?: Row) => find(name, q),
        findFirst: async (q?: Row) => find(name, q)[0] ?? null,
        findUnique: async (q?: Row) => find(name, q)[0] ?? null,
        create: async ({ data }: Row) => { db[name].push(data); return data },
        deleteMany: async ({ where }: Row) => {
            const gone = db[name].filter(r => matches(r, where))
            db[name] = db[name].filter(r => !gone.includes(r))
            return { count: gone.length }
        },
    })
    const locks: string[] = []
    const prisma: Row = {
        ...Object.fromEntries(Object.keys(db).map(name => [name, table(name)])),
        $queryRaw: async (_: unknown, key: string) => { locks.push(key) },
        $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
    }
    return { db, reads, locks, prisma }
})
vi.mock("@/lib/prisma", () => ({ prisma: state.prisma }))

import { AttendancePunchRetentionService as Retention, PUNCH_BATCH } from "@/lib/services/attendance-punch-retention.service"
import { AttendanceEngineService as Engine } from "@/lib/services/attendance-engine.service"

const db = state.db
/** 10:00 in Cairo on 2 January 2028: 2026's are due. */
const NOW = new Date("2028-01-02T08:00:00Z")

let made = 0
const punch = (local: string, more: Row = {}) => {
    const row = { id: `p${String(++made).padStart(5, "0")}`, companyId: "c1", userId: "u1", hardwareUserId: "1", status: "ACCEPTED", voidedAt: null, punchAtLocal: new Date(`${local}:00Z`), ...more }
    db.attendancePunch.push(row)
    return row.id as string
}
const day = (date: string, locked: boolean, more: Row = {}) =>
    db.attendanceDay.push({ companyId: "c1", userId: "u1", date: new Date(`${date}T00:00:00Z`), lockedByPayrollRunId: locked ? "run" : null, lockedBySettlementId: null, ...more })
const run = (month: string, status = "APPROVED", more: Row = {}) =>
    db.payrollRun.push({ id: `run-${month}`, companyId: "c1", year: Number(month.slice(0, 4)), month: Number(month.slice(5)), status, periodStart: null, periodEnd: null, attendanceIncluded: true, ...more })
const kept = () => db.attendancePunch.map(p => p.id)

beforeEach(() => {
    for (const name of Object.keys(db)) db[name] = []
    state.reads.length = 0
    state.locks.length = 0
    db.company.push({ id: "c1", timezone: "Africa/Cairo", payrollCloseDay: null, payrollDay: 1, paydayLastDay: true, paydayNextMonth: false, paydayMove: "BEFORE" })
    // Every test's company began in January 2026, with a punch its days start from.
    punch("2026-01-04T09:00", { id: "first" })
    vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("what the nightly job deletes", () => {
    it("deletes a paid month's punches once their own year and the next are over", async () => {
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-03-10T09:00"); punch("2026-03-10T17:00")
        expect(await Retention.prune(NOW)).toBe(2)
        expect(kept()).toEqual(["first"])
    })

    it("deletes nothing a moment before", async () => {
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-03-10T09:00")
        expect(await Retention.prune(new Date("2027-12-31T21:59:00Z"))).toBe(0)
        // Midnight in Cairo, still the 31st in UTC.
        expect(await Retention.prune(new Date("2027-12-31T22:00:00Z"))).toBe(1)
    })

    it("goes by each company's own calendar", async () => {
        db.company[0].timezone = "America/New_York"
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-03-10T09:00")
        expect(await Retention.prune(new Date("2028-01-01T04:59:00Z"))).toBe(0)
        expect(await Retention.prune(new Date("2028-01-01T05:00:00Z"))).toBe(1)
    })

    it("leaves every punch from the kept years, and the last evening before them", async () => {
        run("2026-12"); run("2027-01")
        for (const d of ["2026-12-30", "2026-12-31", "2027-01-01"]) day(d, true)
        punch("2026-12-30T22:00")
        const evening = punch("2026-12-31T22:00"), morning = punch("2027-01-01T06:00")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first", evening, morning])
    })

    it("leaves the whole of a December that January's payroll reaches into", async () => {
        db.company[0].payrollCloseDay = 25
        run("2026-11"); run("2026-12"); run("2027-01")
        for (const d of ["2026-11-10", "2026-12-02", "2026-12-28"]) day(d, true)
        punch("2026-11-10T09:00")
        const [early, late] = [punch("2026-12-02T09:00"), punch("2026-12-28T09:00")]
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first", early, late])
    })

    it("leaves a month whose payroll was never approved, a draft included", async () => {
        run("2026-04", "DRAFT")
        day("2026-03-10", false); day("2026-04-10", false)
        const open = [punch("2026-03-10T09:00"), punch("2026-04-10T09:00")]
        expect(await Retention.prune(NOW)).toBe(0)
        expect(kept()).toEqual(["first", ...open])
    })

    it("leaves a month whole while the days after its close are still open", async () => {
        db.company[0].payrollCloseDay = 25
        run("2026-03")
        day("2026-03-10", true); day("2026-03-28", false)
        const both = [punch("2026-03-10T09:00"), punch("2026-03-28T09:00")]
        expect(await Retention.prune(NOW)).toBe(0)
        expect(kept()).toEqual(["first", ...both])
        // April approved: its days, 26 March on, are paid too.
        run("2026-04")
        db.attendanceDay[1].lockedByPayrollRunId = "run"
        expect(await Retention.prune(NOW)).toBe(2)
    })

    it("leaves a paid month's edge beside one that's open, for the night shift between them", async () => {
        run("2026-03")
        day("2026-03-30", true); day("2026-03-31", true); day("2026-04-01", false)
        punch("2026-03-30T09:00")
        const evening = punch("2026-03-31T22:00"), morning = punch("2026-04-01T06:00")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first", evening, morning])
    })

    it("leaves that edge too where the open month has no day worked out yet, until it's paid", async () => {
        run("2026-03")
        for (const d of ["2026-03-01", "2026-03-30", "2026-03-31"]) day(d, true)
        const first = punch("2026-03-01T06:00")
        punch("2026-03-30T09:00")
        const evening = punch("2026-03-31T23:30")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first", first, evening])
        run("2026-04")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first", first])
        run("2026-02")
        expect(await Retention.prune(NOW)).toBe(1)
    })

    it("leaves one nobody is matched to, and one that counts on no day", async () => {
        run("2026-03")
        day("2026-03-10", true)
        const stay = [punch("2026-03-10T09:00", { userId: null }), punch("2026-03-10T09:05", { userId: "owner" })]
        expect(await Retention.prune(NOW)).toBe(0)
        expect(kept()).toEqual(["first", ...stay])
    })

    it("deletes a locked day's withdrawn, rejected and undecided punches with it: nobody can decide them any more", async () => {
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-03-10T09:00", { status: "FLAGGED" }); punch("2026-03-10T09:01", { status: "REJECTED" }); punch("2026-03-10T09:02", { voidedAt: new Date() })
        expect(await Retention.prune(NOW)).toBe(3)
    })

    it("takes a day a final settlement counted as locked", async () => {
        run("2026-03")
        day("2026-03-10", false, { lockedBySettlementId: "s1" })
        punch("2026-03-10T09:00")
        expect(await Retention.prune(NOW)).toBe(1)
    })

    it("keeps the company's first punch, which its days start from", async () => {
        run("2026-01")
        day("2026-01-04", true)
        punch("2026-01-04T17:00")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toEqual(["first"])
    })

    it("touches one company's punches only by its own payroll", async () => {
        db.company.push({ ...db.company[0], id: "c2" })
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-02-01T09:00", { companyId: "c2", userId: "u2" })
        const theirs = punch("2026-03-10T09:00", { companyId: "c2", userId: "u2" })
        day("2026-03-10", false, { companyId: "c2", userId: "u2" })
        punch("2026-03-10T09:00")
        expect(await Retention.prune(NOW)).toBe(1)
        expect(kept()).toContain(theirs)
    })

    it("works in batches past what it keeps, under the month's locks, and says what it deleted", async () => {
        run("2026-03")
        day("2026-03-10", true)
        for (let i = 0; i < PUNCH_BATCH; i++) punch("2026-03-10T08:00", { userId: "owner" })
        for (let i = 0; i < PUNCH_BATCH + 5; i++) punch("2026-03-10T09:00")
        expect(await Retention.prune(NOW)).toBe(PUNCH_BATCH + 5)
        expect(kept()).toHaveLength(PUNCH_BATCH + 1)
        expect([...new Set(state.locks)]).toEqual(["attendance-month:c1:2026-02", "attendance-month:c1:2026-03", "attendance-month:c1:2026-04"])
        expect(db.auditLog.map(a => [a.action, a.companyId, a.details.month])).toEqual(db.auditLog.map(() => ["SYSTEM_PRUNE_PUNCHES", "c1", "2026-03"]))
        expect(db.auditLog.reduce((sum, a) => sum + a.details.deletedCount, 0)).toBe(PUNCH_BATCH + 5)
        // Again the next night: nothing left to do, and nothing said.
        const said = db.auditLog.length
        expect(await Retention.prune(NOW)).toBe(0)
        expect(db.auditLog).toHaveLength(said)
    })

    it("stops at the night's most, inside a month too, and goes on from there the next night", async () => {
        run("2026-03")
        day("2026-03-10", true)
        for (let i = 0; i < PUNCH_BATCH + 700; i++) punch("2026-03-10T09:00")
        expect(await Retention.prune(NOW, PUNCH_BATCH + 200)).toBe(PUNCH_BATCH + 200)
        expect(kept()).toHaveLength(501)
        expect(await Retention.prune(NOW, PUNCH_BATCH + 200)).toBe(500)
        expect(kept()).toEqual(["first"])
    })

    it("goes on past a company that fails, and still fails the job", async () => {
        db.company.unshift({ ...db.company[0], id: "c0", timezone: "Not/AZone" })
        punch("2026-03-10T09:00", { companyId: "c0" })
        run("2026-03")
        day("2026-03-10", true)
        punch("2026-03-10T09:00")
        let said = ""
        await Retention.prune(NOW).catch(e => { said = e.message })
        expect(said).toContain("c0")
        expect(db.attendancePunch.filter(p => p.companyId === "c1").map(p => p.id)).toEqual(["first"])
    })
})

describe("a month whose punches may be gone", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW) })
    afterEach(() => { vi.useRealTimers() })

    it("is never set beside what was paid again: everyone in it would read as absent", async () => {
        run("2026-03"); run("2026-04")
        day("2026-03-10", true)
        expect(await Engine.recomputeMonth("c1", "2026-03")).toMatchObject({ locked: true, discrepancies: 0, written: 0, removed: 0 })
        expect(state.reads).not.toContain("attendancePunch")
        expect(db.attendanceDay).toHaveLength(1)
    })

    it("can't be simulated once it's paid", async () => {
        run("2026-03")
        let said = ""
        await Engine.simulate("c1", "2026-03", {} as never).catch(e => { said = e.message })
        expect(said).toBe("PUNCHES_NOT_KEPT")
    })

    it("is only ever one before the kept years", async () => {
        expect(await Retention.mayBeGone(state.prisma as never, "c1", "2026-12", "2028-01-02")).toBe(true)
        expect(await Retention.mayBeGone(state.prisma as never, "c1", "2027-01", "2028-01-02")).toBe(false)
        expect(await Retention.mayBeGone(state.prisma as never, "c1", "2026-12", "2027-12-31")).toBe(false)
        db.company[0].payrollCloseDay = 25
        expect(await Retention.mayBeGone(state.prisma as never, "c1", "2026-12", "2028-01-02")).toBe(false)
        expect(await Retention.mayBeGone(state.prisma as never, "c1", "2026-11", "2028-01-02")).toBe(true)
    })
})
