import { beforeEach, describe, expect, it, vi } from "vitest"
import { encodeGrants } from "./permissions/grants"

/**
 * The renewals register's service and route (LATER_CHANGES_PLAN.md §7.86):
 * who sees which, and changing the next date or stopping it, for one or
 * several. Against a few made-up rows kept in memory, filtered as the service
 * asks, as lib/obligation-renewals.test.ts does.
 */

type Row = Record<string, any>
const state = vi.hoisted(() => ({ rows: [] as Row[], logged: [] as Row[], viewer: null as Row | null, locked: [] as string[][] }))

vi.mock("@/lib/prisma", () => {
    const is = (have: any, want: any): boolean => {
        if (want === null || typeof want !== "object") return (have ?? null) === want
        if (typeof want.getTime === "function") return have?.getTime() === want.getTime()
        if ("not" in want) return !is(have, want.not)
        if ("in" in want) return want.in.includes(have)
        if ("contains" in want) return String(have).toLowerCase().includes(want.contains.toLowerCase())
        throw new Error(`filter not known here: ${JSON.stringify(want)}`)
    }
    const person = (one: Row, where: Row): boolean => Object.entries(where).every(([field, want]) =>
        field === "OR" ? want.some((w: Row) => person(one, w)) : field === "AND" ? [want].flat().every((w: Row) => person(one, w)) : field === "NOT" ? !person(one, want) : is(one[field], want))
    const fits = (row: Row, where: Row): boolean => Object.entries(where).every(([field, want]) =>
        field === "OR" ? want.some((w: Row) => fits(row, w))
            : field === "AND" ? [want].flat().every((w: Row) => fits(row, w))
            : field === "repeatedAs" ? !state.rows.some(r => r.repeatOfId === row.id)
            : field === "assignees" ? ("none" in want ? !row.assignees.some((a: Row) => person(a, want.none)) : row.assignees.some((a: Row) => person(a, want.some)))
            : is(row[field], want))
    const db: Row = {
        obligation: {
            findMany: async ({ where }: Row) => state.rows.filter(r => fits(r, where)).map(r => ({ ...r })),
            update: async ({ where, data }: Row) => Object.assign(state.rows.find(r => r.id === where.id)!, data),
        },
        client: { findMany: async () => [{ id: "k1", name: "Nile Foods", nameAr: null }] },
        company: { findMany: async () => [{ id: "c1", timezone: "Africa/Cairo" }] },
        $queryRaw: async (_sql: unknown, ids: Row) => { state.locked.push(ids.values); return [] },
    }
    db.$transaction = async (run: (tx: Row) => unknown) => run(db)
    return { prisma: db }
})
vi.mock("@/lib/storage", () => ({ supabase: null }))
vi.mock("@/lib/owners", () => ({ notOwnerNow: () => ({ owner: false }) }))
vi.mock("@/lib/services/owner.service", () => ({ holdAssignees: async () => new Set() }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notifyMany: async () => { throw new Error("nobody is told of a renewal") } } }))
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: {
        log: async (action: string, _type: string, id: string, { tx: _tx, ...entry }: Row = {}) => { state.logged.push({ action, id, details: entry.details }) },
        logSystemError: async () => "ref", friendlyErrorMessage: () => "error",
    },
}))
vi.mock("next-auth", () => ({ getServerSession: async () => state.viewer && { user: state.viewer } }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))

const at = (day: string) => new Date(`${day}T10:00:00.000Z`)
const TOUCHED = new Date("2027-01-01T00:00:00Z")
const row = (id: string, deadline: string, fields: Row = {}) => {
    state.rows.push({
        id, title: id, companyId: "c1", clientId: null, recurrence: "MONTHLY", status: "PENDING", deadline: at(deadline), extendedTo: null,
        repeatOfId: null, repeatStoppedAt: null, nextDeadline: null, repeatBase: null, repeatDay: null, updatedAt: TOUCHED,
        assignees: [{ id: "e1", teamLeaderId: "lead", owner: false }], ...fields,
    })
}
const admin = { id: "a1", role: "ADMIN", companyId: "c1", name: "Aya", grants: encodeGrants({ "obligations.create": "COMPANY", "obligations.edit_details": "COMPANY" }) }
const lead = { ...admin, id: "lead", role: "TEAM_LEADER", grants: encodeGrants({ "obligations.edit_details": "TEAM" }) }
const adds = { ...admin, id: "a2", grants: encodeGrants({ "obligations.create": "COMPANY" }) }
const root = { id: "sa", role: "SUPER_ADMIN", companyId: null, name: "Root" }
const as = (user: Row) => ({ user }) as never
const register = async () => (await import("./services/obligation-renewal.service")).ObligationRenewalService
const ids = async (user: Row = admin, filters: Row = {}) => (await (await register()).list(as(user), filters)).map(r => r.id)
const kept = (id: string) => { const { nextDeadline, repeatBase, repeatDay, repeatStoppedAt, updatedAt } = state.rows.find(r => r.id === id)!; return { nextDeadline, repeatBase, repeatDay, stopped: !!repeatStoppedAt, updatedAt } }

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2027-01-02T08:00:00Z"))
    state.rows = []; state.logged = []; state.locked = []; state.viewer = admin
    return () => { vi.useRealTimers() }
})

describe("the register's list", () => {
    it("holds each that will have a next one, the soonest first", async () => {
        row("later", "2027-01-25")
        row("soon", "2027-01-10")
        row("moved", "2027-01-05", { nextDeadline: at("2027-03-15"), repeatBase: at("2027-02-05"), repeatDay: 5 })
        row("once only", "2027-01-10", { recurrence: "ONE_TIME" })
        row("stopped", "2027-01-10", { repeatStoppedAt: at("2027-01-01") })
        row("archived", "2027-01-10", { status: "ARCHIVED" })
        row("renewed", "2026-12-10"); row("its next", "2027-01-12", { repeatOfId: "renewed" })
        row("owner's", "2027-01-10", { assignees: [{ id: "o1", teamLeaderId: null, owner: true }] })
        row("another company's", "2027-01-10", { companyId: "c2" })
        const list = await (await register()).list(as(admin))
        expect(list.map(r => [r.id, r.next, r.then])).toEqual([["soon", "2027-02-10", null], ["its next", "2027-02-12", null], ["later", "2027-02-25", null], ["moved", "2027-03-15", "2027-04-05"]])
        expect(list[3]).toMatchObject({ current: "2027-01-05", usual: "2027-02-05", once: true, keeps: 5, from: "2027-01-06", mayChange: true })
    })

    it("narrows by name, employee and client, inside what its viewer sees", async () => {
        row("VAT return", "2027-01-10", { clientId: "k1" })
        row("Payroll tax", "2027-01-11", { assignees: [{ id: "e2", teamLeaderId: null, owner: false }] })
        row("VAT elsewhere", "2027-01-10", { companyId: "c2" })
        expect(await ids(admin, { search: "vat" })).toEqual(["VAT return"])
        expect(await ids(admin, { employeeId: "e2" })).toEqual(["Payroll tax"])
        expect(await ids(admin, { clientId: "k1" })).toEqual(["VAT return"])
        // A company named by anyone but a Super Admin changes nothing.
        expect(await ids(admin, { companyId: "c2" })).toEqual(["VAT return", "Payroll tax"])
        expect(await ids(root, { companyId: "c2" })).toEqual(["VAT elsewhere"])
    })

    it("is a team's for its leader, and only read by whoever adds obligations and doesn't edit them", async () => {
        row("team's", "2027-01-10"); row("another team's", "2027-01-11", { assignees: [{ id: "e2", teamLeaderId: "x", owner: false }] })
        expect(await ids(lead)).toEqual(["team's"])
        const read = await (await register()).list(as(adds))
        expect(read.map(r => r.mayChange)).toEqual([false, false])
        await expect((await register()).stop(as(adds), ["team's"])).rejects.toThrow("ACCESS_DENIED")
        await expect((await register()).stop(as(lead), ["another team's"])).rejects.toThrow("ACCESS_DENIED")
    })

    it("isn't for someone who neither adds nor edits obligations", async () => {
        await expect(ids({ id: "e1", role: "EMPLOYEE", companyId: "c1" })).rejects.toThrow("ACCESS_DENIED")
    })
})

describe("changing the next date", () => {
    it("is from then on, or for the next one alone, and leaves the one there is now as it was", async () => {
        row("on", "2027-01-20"); row("once", "2027-01-20")
        const service = await register()
        expect(await service.change(as(admin), ["on"], "2027-02-25", false)).toEqual({ changed: 1, left: 0 })
        expect(await service.change(as(admin), ["once"], "2027-02-25", true)).toEqual({ changed: 1, left: 0 })
        expect(kept("on")).toEqual({ nextDeadline: at("2027-02-25"), repeatBase: null, repeatDay: 25, stopped: false, updatedAt: TOUCHED })
        expect(kept("once")).toEqual({ nextDeadline: at("2027-02-25"), repeatBase: at("2027-02-20"), repeatDay: 20, stopped: false, updatedAt: TOUCHED })
        expect(state.rows.map(r => r.deadline)).toEqual([at("2027-01-20"), at("2027-01-20")])
        expect(state.logged).toEqual([
            { action: "CHANGE_OBLIGATION_RENEWAL", id: "on", details: { title: "on", from: "2027-02-20T10:00:00.000Z", to: "2027-02-25T10:00:00.000Z", nextOnly: false } },
            { action: "CHANGE_OBLIGATION_RENEWAL", id: "once", details: { title: "once", from: "2027-02-20T10:00:00.000Z", to: "2027-02-25T10:00:00.000Z", nextOnly: true } },
        ])
    })

    it("gives several one day, leaving out any it doesn't come after or that renewed meanwhile", async () => {
        row("a", "2027-01-20"); row("b", "2027-01-25", { recurrence: "YEARLY" }); row("late", "2027-03-20"); row("renewed", "2027-01-20"); row("next", "2027-02-20", { repeatOfId: "renewed" })
        expect(await (await register()).change(as(admin), ["a", "b", "late", "renewed", "a"], "2027-03-01", false)).toEqual({ changed: 2, left: 2 })
        expect([kept("a").nextDeadline, kept("b").nextDeadline, kept("late").nextDeadline, kept("renewed").nextDeadline]).toEqual([at("2027-03-01"), at("2027-03-01"), null, null])
        expect(state.locked).toEqual([["a", "b", "late", "renewed"]])
    })

    it("takes many, some at a time", async () => {
        const many = Array.from({ length: 120 }, (_, i) => `o${i}`)
        for (const id of many) row(id, "2027-01-20")
        expect(await (await register()).change(as(admin), many, "2027-02-25", false)).toEqual({ changed: 120, left: 0 })
        expect(state.locked.map(l => l.length)).toEqual([50, 50, 20])
    })
})

describe("stopping", () => {
    it("is for good, with nothing deleted, and written in the audit log", async () => {
        row("a", "2027-01-20"); row("b", "2027-01-25")
        expect(await (await register()).stop(as(admin), ["a", "b"])).toEqual({ changed: 2, left: 0 })
        expect(state.rows).toHaveLength(2)
        expect(kept("a")).toMatchObject({ stopped: true, updatedAt: TOUCHED })
        expect(await ids()).toEqual([])
        expect(state.logged[0]).toEqual({ action: "STOP_OBLIGATION_RENEWAL", id: "a", details: { title: "a", nextDeadline: "2027-02-20T10:00:00.000Z" } })
        // Again, there's nothing left to stop.
        await expect((await register()).stop(as(admin), ["a"])).rejects.toThrow("RENEWAL_CHANGED")
    })

    it("is refused whole when one of them isn't theirs", async () => {
        row("a", "2027-01-20"); row("theirs", "2027-01-20", { companyId: "c2" })
        await expect((await register()).stop(as(admin), ["a", "theirs"])).rejects.toThrow("ACCESS_DENIED")
        expect(kept("a").stopped).toBe(false)
    })
})

describe("the route", () => {
    const ask = async (method: "PUT" | "DELETE", body: object) => {
        const route = await import("@/app/api/obligations/renewals/route")
        const res = await route[method](new Request("http://localhost/api/obligations/renewals", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) } as never)
        return { status: res.status, body: await res.json() }
    }

    it("changes, and stops", async () => {
        row("a", "2027-01-20")
        expect(await ask("PUT", { ids: ["a"], day: "2027-02-25", once: false })).toMatchObject({ status: 200, body: { data: { changed: 1, left: 0 } } })
        expect(await ask("DELETE", { ids: ["a"] })).toMatchObject({ status: 200, body: { data: { changed: 1, left: 0 } } })
    })

    it("refuses what isn't a renewal's, whoever doesn't edit obligations, and one that changed meanwhile", async () => {
        row("a", "2027-01-20")
        for (const body of [{}, { ids: [], day: "2027-02-25", once: false }, { ids: ["a"], day: "2027-02-30", once: false }, { ids: ["a"], day: "2027-02-25" }]) expect((await ask("PUT", body)).status).toBe(400)
        expect((await ask("PUT", { ids: ["a"], day: "2027-01-20", once: false })).status).toBe(409)
        expect((await ask("DELETE", { ids: ["gone"] })).status).toBe(409)
        state.viewer = { id: "e1", role: "EMPLOYEE", companyId: "c1" }
        expect((await ask("DELETE", { ids: ["a"] })).status).toBe(403)
        expect(kept("a").stopped).toBe(false)
    })
})
