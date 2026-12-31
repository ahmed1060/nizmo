import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { creditByYear, creditCovers, creditFor } from "./day-off-credit"

/**
 * Every day of leave comes out of the credit of the year it falls in
 * (LATER_CHANGES_PLAN.md §7.81): the annual reset, and whatever changes that
 * leave before it or after it, against tables kept in memory.
 *
 * Salma and Karim are two real cases of 31 December 2026, with made-up names.
 */

type Row = Record<string, any>
const day = (d: string) => new Date(`${d}T00:00:00.000Z`)
const tables = { users: [] as Row[], leave: [] as Row[], snapshots: [] as Row[] }

const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) =>
    want && typeof want === "object" ? ("gte" in want ? row[key] >= want.gte : row[key] < want.lt) : row[key] === want)
const table = (rows: () => Row[]) => ({
    findMany: async ({ where = {} }: Row) => rows().filter(r => matches(r, where)).map(r => ({ ...r })),
    findUnique: async ({ where }: Row) => { const row = rows().find(r => matches(r, where)); return row ? { ...row } : null },
    update: async ({ where, data }: Row) => Object.assign(rows().find(r => matches(r, where))!, data),
    updateMany: async ({ where, data }: Row) => {
        const found = rows().filter(r => matches(r, where))
        for (const row of found) for (const [key, by] of Object.entries(data as Row)) row[key] -= by.decrement
        return { count: found.length }
    },
    createMany: async ({ data }: Row) => {
        const added = data.filter((d: Row) => !rows().some(r => r.userId === d.userId && r.year === d.year))
        rows().push(...added)
        return { count: added.length }
    },
})
const logged: Row[] = []
const db: any = {
    user: table(() => tables.users), dayOffRequest: table(() => tables.leave), dayOffCreditSnapshot: table(() => tables.snapshots),
    $queryRaw: async () => [], $transaction: async (run: any) => run(db),
}
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (action: string, _on: string, id: string, { details }: Row) => { logged.push({ action, id, ...details }) } } }))

const { CronService } = await import("./services/cron.service")
const { moveCredit, takenFromBalance } = await import("./services/day-off-credit.service")

const took = (userId: string, date: string, endDate: string | null, daysDeducted: number, more: Row = {}) =>
    ({ userId, date: day(date), endDate: endDate && day(endDate), daysDeducted, status: "APPROVED", deductionType: "CREDIT", ...more })
const left = (id: string) => tables.users.find(u => u.id === id)!.dayOffCredit
const closing = (id: string, year = 2026) => tables.snapshots.find(s => s.userId === id && s.year === year)!
const KARIM = () => tables.leave.find(l => l.userId === "karim" && l.endDate) as any

beforeEach(() => {
    logged.length = 0
    tables.snapshots = []
    tables.users = [
        { id: "salma", baseDayOffCredit: 30, dayOffCredit: 26, lastDayOffResetYear: 2026 },
        { id: "karim", baseDayOffCredit: 30, dayOffCredit: 13, lastDayOffResetYear: 2026 },
        { id: "nour", baseDayOffCredit: 21, dayOffCredit: 20, lastDayOffResetYear: 2026 },
    ]
    tables.leave = [
        took("salma", "2026-12-29", null, 1), took("salma", "2027-01-02", "2027-01-04", 3),
        took("karim", "2026-12-05", null, 1), took("karim", "2026-12-12", null, 1), took("karim", "2026-12-19", null, 1),
        took("karim", "2026-12-31", "2027-01-16", 14),
        // None of these is credit taken in 2027.
        took("nour", "2026-12-10", null, 1), took("nour", "2026-12-24", "2027-01-04", 10, { deductionType: "SALARY" }),
        took("nour", "2027-01-10", null, 0, { status: "PENDING" }), took("nour", "2027-01-20", null, 2, { status: "REJECTED" }),
    ]
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2027-01-01T01:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

describe("days of leave by year", () => {
    it("are its work days in each, adding up to what was taken", () => {
        // 31 December is a Thursday; 1, 8 and 15 January are Fridays, which leave doesn't count.
        expect(creditByYear({ date: day("2026-12-31"), endDate: day("2027-01-16") }, 14)).toEqual([{ year: 2026, days: 1 }, { year: 2027, days: 13 }])
        expect(creditByYear({ date: day("2027-01-02"), endDate: day("2027-01-04") }, 3)).toEqual([{ year: 2027, days: 3 }])
        expect(creditByYear({ date: day("2026-12-30"), endDate: null }, 0.333)).toEqual([{ year: 2026, days: 0.333 }])
        expect(creditByYear({ date: day("2026-12-31"), endDate: day("2027-01-02") }, 0)).toEqual([])
    })
})

describe("the credit a leave can draw on", () => {
    const overNewYear = { date: day("2026-12-30"), endDate: day("2027-01-02") } // Two work days of 2026, one of 2027.
    const from = (balance: number, closed: [number, number][] = []) => ({ balance, closed: new Map(closed) })

    it("is the balance until its year is closed, then that year's own", () => {
        expect(creditFor({ date: day("2026-12-26") }, from(29))).toBe(29)
        expect(creditFor({ date: day("2026-12-26") }, from(0, [[2026, 4]]))).toBe(4)
        expect(creditFor({ date: day("2027-01-05") }, from(0, [[2026, 4]]))).toBe(0)
        expect(creditFor(overNewYear, from(13))).toBe(13)
    })

    it("over a closed year and this one is what both cover together, and no more", () => {
        const left = from(30, [[2026, 2]])
        expect(creditFor(overNewYear, left)).toBe(3)
        expect([creditCovers(overNewYear, 0, 3, left), creditCovers(overNewYear, 0, 3.5, left)]).toEqual([true, false])
        expect(creditFor(overNewYear, from(0, [[2026, 9]]))).toBeLessThan(1)
    })
})

describe("the annual reset", () => {
    it("takes January's days from the new year, and leaves the old one without them", async () => {
        expect(await CronService.resetDayOffCredits()).toMatchObject({ count: 3, snapshots: 3, year: 2027 })
        expect([closing("salma").remainingCredit, left("salma")]).toEqual([29, 27])
        expect([closing("karim").remainingCredit, left("karim")]).toEqual([26, 17])
        expect([closing("nour").remainingCredit, left("nour")]).toEqual([20, 21])
        expect(logged.find(l => l.id === "karim")).toMatchObject({ action: "SYSTEM_DAY_OFF_RESET", creditWas: 13, daysInNewYear: 13, creditNow: 17 })
        expect(logged.find(l => l.id === "nour")).not.toHaveProperty("daysInNewYear")
    })

    it("run again, changes nothing", async () => {
        expect(await CronService.resetDayOffCredits()).toMatchObject({ count: 3 })
        const after = structuredClone(tables)
        expect(await CronService.resetDayOffCredits()).toMatchObject({ count: 0, snapshots: 0 })
        expect(tables).toEqual(after)
    })

    it("leaves alone somebody another run has just reset", async () => {
        // Listed by this run, then done by the other before this one held them.
        const listed = await db.user.findMany({})
        await CronService.resetDayOffCredits()
        const after = structuredClone(tables)
        vi.spyOn(db.user, "findMany").mockResolvedValueOnce(listed)
        expect(await CronService.resetDayOffCredits()).toMatchObject({ count: 0, snapshots: 0 })
        expect(tables).toEqual(after)
    })

    it("a day late, still closes the old year at what it had", async () => {
        // Approved on the 1st, from the balance not renewed yet.
        tables.leave.push(took("nour", "2027-01-01", "2027-01-02", 1))
        await moveCredit(db, tables.leave.at(-1) as any, 0, 1)
        vi.setSystemTime(new Date("2027-01-02T01:00:00Z"))
        await CronService.resetDayOffCredits()
        expect([closing("nour").remainingCredit, left("nour")]).toEqual([20, 20])
    })
})

describe("leave changed around the reset", () => {
    it("gives each year back its own days, once it's closed", async () => {
        await CronService.resetDayOffCredits()
        expect(await moveCredit(db, KARIM(), 14, 0)).toBe(true)
        expect([closing("karim").remainingCredit, left("karim")]).toEqual([27, 30])
        // And takes them again.
        expect(await moveCredit(db, KARIM(), 0, 14)).toBe(true)
        expect([closing("karim").remainingCredit, left("karim")]).toEqual([26, 17])
    })

    it("comes to the same whether it changed before the reset or after it", async () => {
        const fewer = async () => { await moveCredit(db, KARIM(), 14, 7); KARIM().daysDeducted = 7 }
        await fewer()
        await CronService.resetDayOffCredits()
        const before = [closing("karim").remainingCredit, left("karim")]
        tables.snapshots = []
        Object.assign(tables.users[1], { dayOffCredit: 13, lastDayOffResetYear: 2026 })
        KARIM().daysDeducted = 14
        await CronService.resetDayOffCredits()
        await fewer()
        expect([closing("karim").remainingCredit, left("karim")]).toEqual(before)
    })

    it("approved late for a day in the closed year comes out of that year", async () => {
        await CronService.resetDayOffCredits()
        const late = { userId: "nour", date: day("2026-12-26"), endDate: null }
        expect(await moveCredit(db, late, 0, 1)).toBe(true)
        expect([closing("nour").remainingCredit, left("nour")]).toEqual([19, 21])
        // Never more than that year had left, whatever the new one has.
        expect(await moveCredit(db, late, 0, 19.5)).toBe(false)
        expect([closing("nour").remainingCredit, left("nour")]).toEqual([19, 21])
    })

    it("never takes more than the balance has", async () => {
        expect(await moveCredit(db, { userId: "karim", date: day("2026-12-20"), endDate: null }, 0, 13.5)).toBe(false)
        expect(left("karim")).toBe(13)
    })
})

describe("a profile saved, which works the balance out again", () => {
    it("comes to the same balance on either side of the reset", async () => {
        const saved = async (id: string) => 30 - await takenFromBalance(db, id)
        expect([await saved("salma"), await saved("karim")]).toEqual([26, 13])
        await CronService.resetDayOffCredits()
        // It gave Karim's 13 January days back, as that leave starts in December.
        expect([await saved("salma"), await saved("karim")]).toEqual([27, 17])
    })
})
