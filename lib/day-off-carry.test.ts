import { readFileSync } from "node:fs"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { carryProblem, sumDays, upTo } from "./day-off-carry"
import { changedRole, withGrants } from "./permissions/test-actors"

// The first import of a route loads the whole service graph.
vi.setConfig({ testTimeout: 30_000 })

/**
 * Carrying what's left of a closed year's day off credit into the year after,
 * by hand (LATER_CHANGES_PLAN.md §7.82): through the real route and service,
 * against tables kept in memory, with the annual reset and whatever else works
 * a balance out again on either side of it.
 */

type Row = Record<string, any>
const day = (d: string) => new Date(`${d}T00:00:00.000Z`)
const tables = { users: [] as Row[], leave: [] as Row[], snapshots: [] as Row[] }
const logged: Row[] = []
const state = { session: null as any }

const passes = (value: any, want: any): boolean => {
    if (want === null || typeof want !== "object" || want instanceof Date) return value === want
    return Object.entries(want as Row).every(([op, by]) =>
        op === "gte" ? value >= by : op === "gt" ? value > by : op === "lte" ? value <= by : op === "lt" ? value < by
            : op === "in" ? by.includes(value) : op === "notIn" ? !by.includes(value) : op === "not" ? value !== by
                : op === "contains" ? String(value ?? "").toLowerCase().includes(by.toLowerCase()) : op === "mode")
}
const person = (row: Row) => tables.users.find(u => u.id === row.userId)!
const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) =>
    key === "OR" ? want.some((w: Row) => matches(row, w)) : key === "AND" ? want.every((w: Row) => matches(row, w))
        : key === "user" ? matches(person(row), want) : key === "userId_year" ? matches(row, want)
            : passes(row[key], want))
const write = (row: Row, data: Row) => {
    for (const [key, to] of Object.entries(data)) row[key] = to?.increment !== undefined ? sumDays(row[key], to.increment) : to?.decrement !== undefined ? sumDays(row[key], -to.decrement) : to
    return { ...row }
}
const table = (rows: () => Row[], more: (row: Row) => Row = () => ({})) => ({
    findMany: async ({ where, distinct, skip = 0, take = 1000 }: Row) => {
        const found = rows().filter(r => matches(r, where)).map(r => ({ ...r, ...more(r) }))
        const kept = distinct ? found.filter((r, i) => found.findIndex(o => o[distinct[0]] === r[distinct[0]]) === i).sort((a, b) => b[distinct[0]] - a[distinct[0]]) : found
        return kept.slice(skip, skip + take)
    },
    findUnique: async ({ where }: Row) => { const row = rows().find(r => matches(r, where)); return row ? { ...row } : null },
    count: async ({ where }: Row) => rows().filter(r => matches(r, where)).length,
    update: async ({ where, data }: Row) => write(rows().find(r => matches(r, where))!, data),
    updateMany: async ({ where, data }: Row) => {
        const found = rows().filter(r => matches(r, where))
        found.forEach(row => write(row, data))
        return { count: found.length }
    },
    createMany: async ({ data }: Row) => {
        const added = data.filter((d: Row) => !rows().some(r => r.userId === d.userId && r.year === d.year)).map((d: Row) => ({ carriedDays: 0, note: null, ...d }))
        rows().push(...added)
        return { count: added.length }
    },
})
const db: any = {
    user: table(() => tables.users), dayOffRequest: table(() => tables.leave),
    dayOffCreditSnapshot: table(() => tables.snapshots, row => ({ user: person(row) })),
    rateLimit: { upsert: async () => ({ count: 1 }), deleteMany: async () => ({ count: 0 }) },
    $queryRaw: async () => [],
    // All or nothing, as the database has it.
    $transaction: async (run: any) => {
        const before = structuredClone(tables)
        try { return await run(db) } catch (error) { Object.assign(tables, before); throw error }
    },
}
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: {
        log: async (action: string, _on: string, id: string, { details }: Row) => { logged.push({ action, id, ...details }) },
        logSystemError: async () => "ref", friendlyErrorMessage: () => "error",
    },
}))

const { CronService } = await import("./services/cron.service")
const { moveCredit, takenFromBalance } = await import("./services/day-off-credit.service")
const { carriedInto } = await import("./services/day-off-carry.service")
const route = await import("../app/api/day-off-years/route")

const ACTORS: Record<string, Row> = {
    admin: { id: "admin", role: "ADMIN", companyId: "c1" },
    otherAdmin: { id: "admin2", role: "ADMIN", companyId: "c2" },
    leader: { id: "tl", role: "TEAM_LEADER", companyId: "c1" },
    employee: { id: "mona", role: "EMPLOYEE", companyId: "c1" },
    superAdmin: { id: "sa", role: "SUPER_ADMIN", companyId: null },
}
// A leader sees no leave of the team's until the company gives them it.
const asLeaderWhoSees = () => { state.session = { user: { ...ACTORS.leader, grants: changedRole("TEAM_LEADER", { "dayoff.view": "TEAM" }) } } }
const as = (name: string) => { state.session = { user: withGrants({ ...ACTORS[name] } as any) } }
const call = async (method: "GET" | "POST" | "DELETE", given: Row = {}) => {
    const req = method === "GET"
        ? new Request(`https://nizmo.test/api/day-off-years?${new URLSearchParams(given)}`)
        : new Request("https://nizmo.test/api/day-off-years", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(given) })
    const res: Response = await (route[method] as any)(req, { params: Promise.resolve({}) })
    const body = await res.json()
    return { status: res.status, body: body.data ?? body }
}
const carry = async (days: Record<string, number>, year = 2026) => (await call("POST", { year, people: Object.entries(days).map(([userId, days]) => ({ userId, days })) })).status
const undo = async (userId: string, year = 2026) => (await call("DELETE", { year, userId })).status
const left = (id: string) => tables.users.find(u => u.id === id)!.dayOffCredit
const closing = (id: string, year = 2026) => tables.snapshots.find(s => s.userId === id && s.year === year)!
const someone = (id: string, more: Row = {}): Row => ({
    id, firstName: id, lastName: "", firstNameAr: null, lastNameAr: null, email: `${id}@nizmo.test`, role: "EMPLOYEE", status: "ACTIVE",
    companyId: "c1", teamLeaderId: null, baseDayOffCredit: 21, dayOffCredit: 21, lastDayOffResetYear: 2026, ...more,
})
const took = (userId: string, date: string, daysDeducted: number, more: Row = {}) =>
    ({ userId, date: day(date), endDate: null, daysDeducted, status: "APPROVED", deductionType: "CREDIT", ...more })

beforeEach(async () => {
    logged.length = 0
    tables.snapshots = []
    tables.users = [
        someone("mona", { dayOffCredit: 9, teamLeaderId: "tl" }), someone("omar", { dayOffCredit: 4.5 }), someone("used", { dayOffCredit: 0 }),
        someone("tl", { role: "TEAM_LEADER", dayOffCredit: 6 }), someone("gone", { status: "ARCHIVED", dayOffCredit: 5 }),
        someone("far", { companyId: "c2", dayOffCredit: 7 }),
    ]
    tables.leave = [took("mona", "2026-03-02", 12), took("mona", "2026-05-04", 2, { deductionType: "SALARY" }), took("omar", "2026-07-06", 16.5)]
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2027-01-01T01:00:00Z"))
    await CronService.resetDayOffCredits()
    logged.length = 0
    as("admin")
})
afterEach(() => { vi.useRealTimers() })

describe("how many days can be carried", () => {
    it("is whole and half days up to what was left, or exactly all of it", () => {
        expect([carryProblem(3, 9), carryProblem(0.5, 9), carryProblem(9, 9), carryProblem(3.33, 3.33)]).toEqual([null, null, null, null])
        expect([carryProblem(9.5, 9), carryProblem(1, 0)]).toEqual(["more", "more"])
        expect([carryProblem(0, 9), carryProblem(-1, 9), carryProblem(NaN, 9), carryProblem(Infinity, 9), carryProblem(1.2, 9), carryProblem(0, 0)]).toEqual(Array(6).fill("days"))
    })

    it("is all of each person's for several, or up to a limit", () => {
        expect([upTo(9, null), upTo(9, 5), upTo(4.5, 5)]).toEqual([9, 5, 4.5])
    })
})

describe("carrying by hand", () => {
    it("is never done by the reset itself", () => {
        expect([left("mona"), closing("mona").remainingCredit, closing("mona").carriedDays]).toEqual([21, 9, 0])
    })

    it("adds the days to this year's credit, and leaves the closed year's figures as they were", async () => {
        const { baseCredit, remainingCredit } = closing("mona")
        expect(await carry({ mona: 5 })).toBe(200)
        expect(left("mona")).toBe(26)
        expect(closing("mona")).toMatchObject({ baseCredit, remainingCredit, carriedDays: 5 })
        expect(logged).toEqual([expect.objectContaining({ action: "CARRY_DAY_OFF_CREDIT", id: "mona", oldYear: 2026, newYear: 2027, days: 5 })])
    })

    it("for several at once, carries for all of them or for none", async () => {
        expect(await carry({ mona: 5, omar: 4.5 })).toBe(200)
        expect([left("mona"), left("omar")]).toEqual([26, 25.5])
        await undo("mona")
        // Omar's are carried already, so Mona's aren't either.
        expect(await carry({ mona: 5, omar: 4.5 })).toBe(409)
        expect([left("mona"), closing("mona").carriedDays, left("omar")]).toEqual([21, 0, 25.5])
    })

    it("happens once a year for each person, never twice", async () => {
        await carry({ mona: 5 })
        expect(await carry({ mona: 4 })).toBe(409)
        expect([left("mona"), closing("mona").carriedDays]).toEqual([26, 5])
    })

    it("refuses more than was left, a day that isn't one, the same person twice, and nobody", async () => {
        expect(await carry({ mona: 9.5 })).toBe(409)
        expect(await carry({ used: 1 })).toBe(409)
        expect([await carry({ mona: 0 }), await carry({ mona: -2 }), await carry({ mona: 1.2 }), await carry({})]).toEqual([400, 400, 400, 400])
        expect((await call("POST", { year: 2026, people: [{ userId: "mona", days: 1 }, { userId: "mona", days: 1 }] })).status).toBe(400)
        expect([left("mona"), left("used")]).toEqual([21, 21])
    })

    it("refuses a year that isn't the last one closed, and whoever left the company", async () => {
        expect([await carry({ mona: 1 }, 2025), await carry({ mona: 1 }, 2027), await carry({ gone: 1 })]).toEqual([409, 409, 409])
    })

    it("is undone while the balance still holds the days, and can then be done again", async () => {
        await carry({ mona: 5 })
        expect(await undo("mona")).toBe(200)
        expect([left("mona"), closing("mona").carriedDays, closing("mona").remainingCredit]).toEqual([21, 0, 9])
        expect(logged.at(-1)).toMatchObject({ action: "UNDO_CARRY_DAY_OFF_CREDIT", days: 5 })
        // Nothing left to undo.
        expect(await undo("mona")).toBe(409)
        expect(await carry({ mona: 9 })).toBe(200)
        tables.users.find(u => u.id === "mona")!.dayOffCredit = 8.5
        expect(await undo("mona")).toBe(409)
        expect([left("mona"), closing("mona").carriedDays]).toEqual([8.5, 9])
    })
})

describe("days carried, whatever changes after", () => {
    // What saving a profile writes: this allowance, what was carried, less what leave took.
    const saved = async (id: string, base: number) => sumDays(base, await carriedInto(db, id), -(await takenFromBalance(db, id)))

    it("stay on top of the allowance when it's changed or the profile is saved", async () => {
        await carry({ mona: 5 })
        const leave = { userId: "mona", date: day("2027-02-01"), endDate: null }
        await moveCredit(db, leave, 0, 3)
        tables.leave.push(took("mona", "2027-02-01", 3))
        expect(left("mona")).toBe(23)
        expect([await saved("mona", 21), await saved("mona", 30)]).toEqual([23, 32])
        const service = readFileSync("lib/services/user.service.ts", "utf8")
        expect(service).toContain("return baseDayOffCredit + await carriedInto(tx, id) - await takenFromBalance(tx, id)")
        // Under the person's lock, so nothing carried meanwhile is written over.
        expect(service).toMatch(/await holdCredit\(tx, id\)\s+return baseDayOffCredit/)
    })

    it("aren't taken a second time by leave in the closed year reconsidered", async () => {
        await carry({ mona: 5 })
        const march = { userId: "mona", date: day("2026-03-02"), endDate: null }
        // 9 were left and 5 went to 2027, so 4 are still there to take.
        expect(await moveCredit(db, march, 12, 16.5)).toBe(false)
        expect(await moveCredit(db, march, 12, 16)).toBe(true)
        expect([closing("mona").remainingCredit, closing("mona").carriedDays, left("mona")]).toEqual([5, 5, 26])
        // Given back, they're the closed year's own again.
        expect(await moveCredit(db, march, 16, 10)).toBe(true)
        expect([closing("mona").remainingCredit, left("mona")]).toEqual([11, 26])
    })

    it("end with the year they were carried into, and the next can carry its own", async () => {
        await carry({ mona: 5 })
        vi.setSystemTime(new Date("2028-01-01T01:00:00Z"))
        await CronService.resetDayOffCredits()
        expect([left("mona"), closing("mona", 2027).remainingCredit, closing("mona", 2027).carriedDays]).toEqual([21, 26, 0])
        expect(closing("mona")).toMatchObject({ remainingCredit: 9, carriedDays: 5 })
        expect(await carriedInto(db, "mona")).toBe(0)
        // 2026's is history now: neither carried nor taken back.
        expect([await undo("mona"), await carry({ omar: 1 })]).toEqual([409, 409])
        expect(await carry({ mona: 2 }, 2027)).toBe(200)
        expect(left("mona")).toBe(23)
    })
})

describe("who may", () => {
    it("carry: the company's Admin and the Super Admin, never for oneself, in another company, or without the permission", async () => {
        for (const [who, status] of [["leader", 403], ["employee", 403], ["otherAdmin", 403], ["superAdmin", 200]] as const) {
            as(who)
            expect([who, await carry({ omar: 1 })]).toEqual([who, status])
            expect([who, await undo("omar")]).toEqual([who, status])
        }
        expect([left("omar"), closing("omar").carriedDays]).toEqual([21, 0])
        // Someone given the permission still can't for themselves.
        state.session = { user: { ...withGrants({ ...ACTORS.admin } as any), id: "mona" } }
        expect([await carry({ mona: 1 }), await carry({ omar: 1 })]).toEqual([403, 200])
        // One of several who isn't theirs refuses them all.
        as("admin")
        expect(await carry({ mona: 1, far: 1 })).toBe(403)
        expect(closing("mona").carriedDays).toBe(0)
    })

    it("see the record: their own company or team, with what was taken and left", async () => {
        const seen = async (who: string, given: Row = {}) => { as(who); const { status, body } = await call("GET", given); return status === 200 ? body.people.map((p: Row) => p.id).sort() : status }
        expect(await seen("admin")).toEqual(["gone", "mona", "omar", "tl", "used"])
        // A company in the address is the Super Admin's to choose alone.
        expect(await seen("admin", { companyId: "c2" })).toEqual(["gone", "mona", "omar", "tl", "used"])
        expect(await seen("otherAdmin")).toEqual(["far"])
        expect(await seen("employee")).toBe(403)
        expect(await seen("superAdmin", { companyId: "c2" })).toEqual(["far"])
        expect(await seen("leader")).toBe(403)
        asLeaderWhoSees()
        const team = (await call("GET")).body.people as Row[]
        expect(team.map(p => p.id)).toContain("mona")
        for (const id of ["omar", "used", "gone", "far"]) expect(team.map(p => p.id)).not.toContain(id)
        // To read, with nothing to press.
        expect(team.every(p => p.action === null)).toBe(true)
        expect(await seen("admin", { search: "OMA" })).toEqual(["omar"])
        expect(await seen("admin", { search: "far" })).toEqual([])
        expect(await seen("admin", { show: "none" })).toEqual(["used"])
        await carry({ mona: 5 })
        expect(await seen("admin", { show: "carried" })).toEqual(["mona"])
        const { body } = await call("GET", { year: "2026" })
        expect(body).toMatchObject({ years: [2026], year: 2026, total: 5 })
        const row = (id: string) => body.people.find((p: Row) => p.id === id)
        expect(row("mona")).toMatchObject({ base: 21, carriedIn: 0, credit: 12, salary: 2, left: 9, carried: 5, now: 26, action: "undo" })
        expect(row("omar")).toMatchObject({ credit: 16.5, left: 4.5, carried: 0, action: "carry" })
        expect([row("used").action, row("gone").action]).toEqual([null, null])
    })
})
