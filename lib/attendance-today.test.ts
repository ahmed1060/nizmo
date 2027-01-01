import { beforeEach, describe, it, expect, vi } from "vitest"
import { encodeGrants } from "./permissions/grants"
import { serializeAccess } from "./features/bundles"
import type { LiveDay } from "./services/attendance-engine.service"

/**
 * Today's attendance on Home (LATER_CHANGES_PLAN.md §7.74): one's own punch,
 * and how many have come. The engine is the real one, over made-up rows, so
 * today is read as it will be once it's over.
 */

const state = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, asked: [] as { of: string; where: any }[], waiting: 0 }))
vi.mock("@/lib/prisma", () => ({
    prisma: new Proxy({}, {
        get: (_, table: string) => ({
            findMany: async ({ where }: { where?: unknown } = {}) => { state.asked.push({ of: table, where }); return state.rows[table] ?? [] },
            findFirst: async () => (state.rows[table] ?? [])[0] ?? null,
            findUnique: async () => null,
            count: async () => state.waiting,
        }),
    }),
}))

const { attendanceNames, attendanceToday, ownDay, ownOf, teamOf } = await import("./services/attendance-today.service")

const today = "2026-12-24", now = new Date("2026-12-24T09:30:00Z")
const day = (over: Partial<LiveDay> = {}): LiveDay => ({ userId: "u1", date: today, status: "INCOMPLETE", firstIn: `${today}T09:00:00`, lastOut: null, punches: 1, lateMinutes: 0, endMinutes: 1020, ...over })
const none = { firstIn: null, punches: 0 }
const grace = { enabled: true, graceMinutes: 15 }
const holding = (grants: Record<string, string>) => ({ id: "u1", role: "EMPLOYEE", companyId: "c1", grants: encodeGrants(grants as any) })

beforeEach(() => { state.rows = {}; state.asked = []; state.waiting = 0 })

describe("one's own day, in a word", () => {
    const word = (over: Partial<LiveDay>, rule: Parameters<typeof ownOf>[1] = grace, waiting = false) => ownOf(day(over), rule, waiting)?.state

    it("is no punch yet, not an absence, before the first one", () => {
        expect(word({ ...none, status: "ABSENT" })).toBe("NONE")
        expect(word({ ...none, status: "NO_SCHEDULE", endMinutes: null })).toBe("NONE")
        expect(word({ ...none, status: "ABSENT" }, grace, true)).toBe("IN_REVIEW")
    })

    it("is late only past the policy's grace, and never where lateness isn't counted", () => {
        expect(word({})).toBe("ON_TIME")
        expect(word({ lateMinutes: 15 })).toBe("ON_TIME")
        expect(ownOf(day({ lateMinutes: 16 }), grace, false)).toEqual({ state: "LATE", arrived: `${today}T09:00:00`, left: null, lateMinutes: 16 })
        expect(word({ lateMinutes: 40 }, { enabled: false, graceMinutes: 0 })).toBe("HERE")
        expect(word({ lateMinutes: 1 }, null)).toBe("LATE")
    })

    it("has the departure once there's one", () => {
        expect(ownOf(day({ status: "PRESENT", punches: 2, lastOut: `${today}T17:04:00` }), grace, false)).toEqual({ state: "ON_TIME", arrived: `${today}T09:00:00`, left: `${today}T17:04:00`, lateMinutes: 0 })
    })

    it("says leave, a rest day, a holiday or a mission as they are, and nothing for a suspension", () => {
        for (const status of ["LEAVE", "REST", "HOLIDAY", "MISSION"] as const) expect(word({ ...none, status })).toBe(status)
        expect(word({ status: "SUSPENDED" })).toBeUndefined()
        // A day off worked, or no schedule: there's nothing to be on time for.
        expect(word({ status: "WORKED_REST_DAY", endMinutes: null })).toBe("HERE")
        // A mission from the start of the day has its departure alone.
        expect(word({ status: "PRESENT", firstIn: null, lastOut: `${today}T16:00:00` })).toBe("MISSION")
    })
})

describe("the day that's going on", () => {
    const last = day({ date: "2026-12-23", firstIn: "2026-12-23T22:00:00", endMinutes: 1440 + 360 })

    it("is last night's shift until a while after its end, unless today has a punch", () => {
        const next = day({ ...none, status: "ABSENT" })
        expect(ownDay([last, next], today, `${today}T03:00:00`)).toBe(last)
        expect(ownDay([last, next], today, `${today}T13:00:00`)).toBe(next)
        const punched = day()
        expect(ownDay([last, punched], today, `${today}T03:00:00`)).toBe(punched)
        // A day shift's is over at midnight.
        expect(ownDay([{ ...last, endMinutes: 1020 }, next], today, `${today}T03:00:00`)).toBe(next)
    })
})

describe("how many came", () => {
    it("counts who came, who's away, and who hasn't punched yet, leaving out days off", () => {
        expect(teamOf([
            day(), day({ status: "WORKED_REST_DAY", punches: 2 }), day({ ...none, status: "ABSENT" }), day({ ...none, status: "LEAVE" }),
            day({ status: "MISSION" }), day({ ...none, status: "REST" }), day({ ...none, status: "HOLIDAY" }), day({ ...none, status: "NO_SCHEDULE" }), day({ status: "SUSPENDED" }),
        ])).toEqual({ came: 2, onLeave: 1, onMission: 1, notYet: 1 })
        expect(teamOf([])).toBeNull()
    })
})

describe("today, read by the engine", () => {
    const punch = (userId: string, at: string) => ({ id: `${userId}-${at}`, userId, punchAtLocal: new Date(`${at}Z`), direction: null, source: "AGENT" })
    const person = (id: string) => ({ id, EmploymentEvent: [], SalaryChange: [] })

    it("is today's punches, though today isn't over, for oneself alone where they see no one else", async () => {
        state.rows = { attendancePunch: [punch("u1", "2026-12-01T09:00:00"), punch("u1", `${today}T08:52:00`)], user: [person("u1")] }
        const { own, team } = await attendanceToday(holding({}), null, "Africa/Cairo", now)
        expect(own).toEqual({ state: "HERE", arrived: `${today}T08:52:00`, left: null, lateMinutes: 0 })
        expect(team).toBeNull()
        // Their own days alone were read, never an owner's.
        const people = state.asked.filter(a => a.of === "user")
        expect(people).toHaveLength(1)
        expect(people[0].where).toMatchObject({ companyId: "c1", id: { in: ["u1"] }, NOT: { ownerPeriods: expect.anything() } })
    })

    it("counts those of the team who still work there, for whoever sees the team's", async () => {
        state.rows = { attendancePunch: [punch("u2", "2026-12-01T09:00:00"), punch("u2", `${today}T08:52:00`)], user: [person("u1"), person("u2")] }
        const { own, team } = await attendanceToday(holding({ "attendance.view_team": "TEAM" }), null, "Africa/Cairo", now)
        expect(own!.state).toBe("NONE")
        expect(team).toEqual({ came: 1, onLeave: 0, onMission: 0, notYet: 0 })
        expect(state.asked.find(a => a.of === "user")!.where).toEqual({ companyId: "c1", status: { notIn: ["DELETED", "ARCHIVED", "SUSPENDED"] }, OR: [{ teamLeaderId: "u1" }, { id: "u1" }] })
    })

    it("counts the team alone where a role's Home has the team's, and leaves out what it hasn't (§7.74)", async () => {
        const company = holding({ "attendance.view_team": "COMPANY" })
        state.rows = { attendancePunch: [punch("u2", "2026-12-01T09:00:00"), punch("u2", `${today}T08:52:00`)], user: [person("u1"), person("u2")] }
        state.asked = []
        const { own, team } = await attendanceToday(company, null, "Africa/Cairo", now, { own: false, team: "TEAM" })
        expect(own).toBeNull()
        expect(team).not.toBeNull()
        expect(state.asked.find(a => a.of === "user")!.where).toMatchObject({ OR: [{ teamLeaderId: "u1" }, { id: "u1" }] })
        expect((await attendanceToday(company, null, "Africa/Cairo", now, { own: true, team: null })).team).toBeNull()
        state.asked = []
        expect(await attendanceToday(company, null, "Africa/Cairo", now, { own: false, team: null })).toEqual({ own: null, team: null })
        expect(state.asked).toEqual([])
    })

    it("has the names behind each number, of the people it counted and nobody else", async () => {
        const named = (id: string, firstName: string) => ({ ...person(id), firstName, lastName: "Ali", firstNameAr: null, lastNameAr: null })
        state.rows = {
            attendancePunch: [punch("u2", "2026-12-01T09:00:00"), punch("u2", `${today}T09:10:00`), punch("u3", `${today}T08:52:00`)],
            user: [named("u2", "Mona"), named("u3", "Tarek")],
        }
        const company = holding({ "attendance.view_team": "COMPANY" })
        const names = (await attendanceNames(company, "c1", "Africa/Cairo", "COMPANY", now))!
        expect(names.date).toBe(today)
        // Whoever came first is first, with when, and nothing else of theirs.
        expect(names.people.came).toEqual([
            { ...named("u3", "Tarek"), at: `${today}T08:52:00` }, { ...named("u2", "Mona"), at: `${today}T09:10:00` },
        ])
        expect([names.people.onLeave, names.people.onMission, names.people.notYet]).toEqual([[], [], []])
        expect(state.asked.find(a => a.of === "user")!.where).toEqual({ companyId: "c1", status: { notIn: ["DELETED", "ARCHIVED", "SUSPENDED"] } })
        // Another company asked for is still their own.
        state.asked = []
        await attendanceNames(company, "c2", "Africa/Cairo", "COMPANY", now)
        expect(state.asked[0].where).toMatchObject({ companyId: "c1" })
    })

    it("names their team alone, where that's all they see or all their Home counts", async () => {
        state.rows = { user: [person("u2")] }
        const team = [{ teamLeaderId: "u1" }, { id: "u1" }]
        for (const [held, show] of [["TEAM", "COMPANY"], ["COMPANY", "TEAM"]] as const) {
            state.asked = []
            await attendanceNames(holding({ "attendance.view_team": held }), "c1", "Africa/Cairo", show, now)
            expect(state.asked[0]).toMatchObject({ of: "user", where: { companyId: "c1", OR: team } })
        }
    })

    it("names nobody to someone who sees only their own, whose Home hasn't the numbers, or without Attendance, and reads nothing", async () => {
        const company = holding({ "attendance.view_team": "COMPANY" })
        expect(await attendanceNames(holding({}), "c1", "Africa/Cairo", "COMPANY", now)).toBeNull()
        expect(await attendanceNames(company, "c1", "Africa/Cairo", null, now)).toBeNull()
        expect(await attendanceNames({ ...company, featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(["HR"]) }) }, "c1", "Africa/Cairo", "COMPANY", now)).toBeNull()
        expect(state.asked).toEqual([])
    })

    it("is nothing for an owner, a company with no punches yet, or a package without Attendance", async () => {
        // The engine has no days for an owner.
        state.rows = { attendancePunch: [punch("u2", "2026-12-01T09:00:00")] }
        expect(await attendanceToday(holding({}), null, "Africa/Cairo", now)).toEqual({ own: null, team: null })
        state.rows = { user: [person("u1")] }
        expect(await attendanceToday(holding({ "attendance.view_team": "COMPANY" }), null, "Africa/Cairo", now)).toEqual({ own: null, team: null })
        state.asked = []
        const without = { ...holding({}), featureAccess: serializeAccess({ unrestricted: false, bundles: new Set(["HR"]) }) }
        expect(await attendanceToday(without, null, "Africa/Cairo", now)).toEqual({ own: null, team: null })
        expect(state.asked).toEqual([])
    })
})
