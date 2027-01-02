import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

/**
 * A repeating obligation's next one, as the overnight run makes it, editing
 * keeps it and deleting leaves it (LATER_CHANGES_PLAN.md §7.86): never once
 * its renewal was stopped, on the date picked for it, and back to the 30th or
 * 31st after February. Against a few made-up rows kept in memory, filtered as
 * the service asks; lib/obligations-repeat-notices.db.test.ts is the same
 * against a real Postgres.
 */

type Row = Record<string, any>
const state = vi.hoisted(() => ({ rows: [] as Row[], logged: [] as Row[], made: 0, onLock: null as ((sql: string, id: string) => void) | null }))

vi.mock("@/lib/prisma", () => {
    const is = (have: any, want: any): boolean => {
        if (want === null || typeof want !== "object") return (have ?? null) === want
        if (typeof want.getTime === "function") return have?.getTime() === want.getTime()
        if ("not" in want) return !is(have, want.not)
        if ("lte" in want) return have <= want.lte
        if ("in" in want) return want.in.includes(have)
        throw new Error(`filter not known here: ${JSON.stringify(want)}`)
    }
    const nextOf = (id: string) => state.rows.find(r => r.repeatOfId === id) ?? null
    const fits = (row: Row, where: Row): boolean => Object.entries(where).every(([field, want]) =>
        field === "OR" ? want.some((w: Row) => fits(row, w))
            : field === "repeatedAs" ? nextOf(row.id) === null
            : is(row[field], want))
    const read = (row: Row | undefined) => row ? { ...row, repeatedAs: nextOf(row.id), repeatOf: state.rows.find(r => r.id === row.repeatOfId) ?? null } : null
    const obligation = {
        findMany: async ({ where }: Row) => state.rows.filter(r => fits(r, where)).map(r => read(r)!),
        findUnique: async ({ where }: Row) => read(state.rows.find(r => r.id === where.id)),
        create: async ({ data }: Row) => {
            const row = { ...base, ...data, id: `made-${++state.made}`, assignees: data.assignees.connect }
            state.rows.push(row)
            return row
        },
        update: async ({ where, data }: Row) => Object.assign(state.rows.find(r => r.id === where.id)!, data),
        delete: async ({ where }: Row) => {
            state.rows = state.rows.filter(r => r.id !== where.id)
            // As the foreign key does.
            for (const row of state.rows) if (row.repeatOfId === where.id) row.repeatOfId = null
        },
    }
    const db: Row = { obligation, user: { update: async () => {} }, $queryRaw: async (sql: TemplateStringsArray, id: string) => { state.onLock?.(sql.join("?"), id); return [] } }
    db.$transaction = async (run: (tx: Row) => unknown) => run(db)
    return { prisma: db }
})
vi.mock("@/lib/storage", () => ({ supabase: null }))
vi.mock("@/lib/services/owner.service", () => ({ holdAssignees: async () => new Set() }))
vi.mock("@/lib/services/notification.service", () => ({ NotificationService: { notifyMany: async () => {} } }))
vi.mock("@/lib/services/audit-log.service", () => ({
    AuditLogService: { log: async (action: string, _type: string, id: string, { tx: _tx, ...entry }: Row = {}) => { state.logged.push({ action, id, ...JSON.parse(JSON.stringify(entry)) }) } },
}))

const base: Row = {
    title: "VAT return", description: "File the return for the month", companyId: "c1", clientId: null, createdById: "a1",
    recurrence: "MONTHLY", status: "APPROVED", difficulty: 0, attachments: null, ratingDue: false, extendedTo: null,
    repeatOfId: null, repeatStoppedAt: null, nextDeadline: null, repeatBase: null, repeatDay: null,
    updatedAt: new Date("2027-01-01T00:00:00Z"), assignees: [{ id: "e1", teamLeaderId: null }],
}
const at = (day: string) => new Date(`${day}T10:00:00.000Z`)
const row = (id: string, deadline: string, fields: Row = {}): Row => { const made = { ...base, id, deadline: at(deadline), ...fields }; state.rows.push(made); return made }
const admin = { user: { id: "sa", role: "SUPER_ADMIN", name: "Root", companyId: null } } as any
const service = async () => import("./services/obligation.service")
/** The overnight run, early on that day, and what there is of the series then, by deadline. */
const overnight = async (day: string) => {
    vi.setSystemTime(new Date(`${day}T03:00:00.000Z`))
    return (await service()).ObligationService.processRecurrentObligations()
}
const deadlines = () => state.rows.map(r => r.deadline.toISOString().slice(0, 10)).sort()

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2027-01-02T08:00:00Z"))
    state.rows = []
    state.logged = []
    state.made = 0
    state.onLock = null
    return () => { vi.useRealTimers() }
})

describe("the overnight run", () => {
    it("takes one of the 30th to 28 February, then back to 30 March", async () => {
        row("jan", "2027-01-30")
        await overnight("2027-01-31")
        expect(state.rows.at(-1)).toMatchObject({ deadline: at("2027-02-28"), repeatDay: 30, repeatBase: null, repeatOfId: "jan", status: "PENDING" })
        await overnight("2027-03-01")
        expect(deadlines()).toEqual(["2027-01-30", "2027-02-28", "2027-03-30"])
    })

    it("catches up to today on the days the series keeps", async () => {
        row("jan", "2027-01-31")
        await overnight("2027-05-10")
        expect(deadlines()).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"])
    })

    it("makes none of a stopped one, however long after, nor asks for anyone's place in it", async () => {
        row("jan", "2027-01-20", { repeatStoppedAt: at("2027-01-05") })
        expect(await overnight("2027-06-01")).toEqual([])
        expect(deadlines()).toEqual(["2027-01-20"])
        const { stillToRecur } = await service()
        const { prisma } = await import("@/lib/prisma")
        expect(await stillToRecur(prisma as never, {})).toEqual([])
    })

    it("makes the next one on the date picked for it, then goes on from it, or is back on the usual one", async () => {
        row("always", "2027-01-20", { nextDeadline: at("2027-02-25"), repeatDay: 25 })
        row("once", "2027-01-20", { title: "Payroll tax", nextDeadline: at("2027-02-25"), repeatBase: at("2027-02-20"), repeatDay: 20 })
        // Made when this one's deadline passes, as any next one is.
        await overnight("2027-01-20")
        expect(state.rows).toHaveLength(2)
        await overnight("2027-01-21")
        await overnight("2027-02-26")
        const of = (title: string) => state.rows.filter(r => r.title === title).map(r => r.deadline.toISOString().slice(0, 10))
        expect(of("VAT return")).toEqual(["2027-01-20", "2027-02-25", "2027-03-25"])
        expect(of("Payroll tax")).toEqual(["2027-01-20", "2027-02-25", "2027-03-20"])
    })

    it("makes each client's, of the same title and date", async () => {
        row("one", "2027-01-20", { clientId: "k1" })
        row("two", "2027-01-20", { clientId: "k2" })
        // Another client's first one, typed by hand on the same date.
        row("three", "2027-02-20", { clientId: "k3" })
        const made = await overnight("2027-01-21")
        expect(made.map(m => m.originalId)).toEqual(["one", "two"])
        expect(state.rows.slice(3).map(r => [r.clientId, r.repeatOfId])).toEqual([["k1", "one"], ["k2", "two"]])
    })

    it("still leaves alone one whose next was made before the two were linked", async () => {
        row("old", "2026-12-20", { clientId: "k1" })
        row("its next", "2027-01-20", { clientId: "k1", status: "PENDING" })
        expect(await overnight("2027-01-02")).toEqual([])
    })
})

describe("deleting one of a series", () => {
    /** Each one left: which it follows, and when its renewal was stopped. */
    const left = () => state.rows.map(r => [r.id, r.repeatOfId, r.repeatStoppedAt?.toISOString().slice(0, 10) ?? null])

    it("keeps it stopped, by stopping the one before it", async () => {
        row("dec", "2026-12-20")
        row("jan", "2027-01-20", { repeatOfId: "dec", repeatStoppedAt: at("2027-01-02"), status: "PENDING" })
        await (await service()).ObligationService.delete("jan", admin)
        expect(left()).toEqual([["dec", null, "2027-01-02"]])
        expect(await overnight("2027-04-01")).toEqual([])
    })

    it("links the two around one in the middle, so it isn't made again", async () => {
        row("nov", "2026-11-20")
        row("dec", "2026-12-20", { repeatOfId: "nov" })
        row("jan", "2027-01-20", { repeatOfId: "dec", repeatStoppedAt: at("2027-01-02") })
        await (await service()).ObligationService.delete("dec", admin)
        expect(left()).toEqual([["nov", null, null], ["jan", "nov", "2027-01-02"]])
        expect(await overnight("2027-04-01")).toEqual([])
        expect(deadlines()).toEqual(["2026-11-20", "2027-01-20"])
    })

    it("keeps the next one's last edit, one saved as the delete waited for it too (found by Codex on #687)", async () => {
        row("nov", "2026-11-20")
        row("dec", "2026-12-20", { repeatOfId: "nov" })
        const jan = row("jan", "2027-01-20", { repeatOfId: "dec" })
        // Held before it's read, so an edit of it is saved before the lock is had, or waits for the delete.
        state.onLock = sql => { if (sql.includes('"repeatOfId" = ?')) jan.updatedAt = at("2027-01-02") }
        await (await service()).ObligationService.delete("dec", admin)
        expect([jan.repeatOfId, jan.updatedAt.toISOString()]).toEqual(["nov", at("2027-01-02").toISOString()])
    })

    it("starts again when the one before it is deleted as it waits, so the older one is held before it's read (found by Codex on #687)", async () => {
        const nov = row("nov", "2026-11-20")
        row("dec", "2026-12-20", { repeatOfId: "nov" })
        const jan = row("jan", "2027-01-20", { repeatOfId: "dec", repeatStoppedAt: at("2027-01-01") })
        const held: string[] = []
        state.onLock = (sql, id) => {
            if (sql.includes('WHERE id = ?')) held.push(id)
            // December's own delete is done by the time January's lock is had.
            if (id === "jan" && jan.repeatOfId === "dec") { state.rows = state.rows.filter(r => r.id !== "dec"); jan.repeatOfId = "nov" }
            // And November is edited before it's held.
            if (id === "nov") nov.updatedAt = at("2027-01-02")
        }
        await (await service()).ObligationService.delete("jan", admin)
        expect(held).toEqual(["dec", "jan", "nov", "jan"])
        expect(left()).toEqual([["nov", null, "2027-01-01"]])
        expect(nov.updatedAt.toISOString()).toBe(at("2027-01-02").toISOString())
    })

    it("leaves the others as they were when it's the first, or still repeats", async () => {
        row("dec", "2026-12-20")
        row("jan", "2027-01-20", { repeatOfId: "dec", status: "PENDING" })
        await (await service()).ObligationService.delete("dec", admin)
        expect(left()).toEqual([["jan", null, null]])
    })
})

describe("editing one of a series", () => {
    const edit = async (id: string, fields: Row = {}) => {
        const saved = state.rows.find(r => r.id === id)!
        return (await service()).ObligationService.editDetails(id, {
            title: saved.title, description: saved.description, difficulty: saved.difficulty, recurrence: saved.recurrence,
            deadline: saved.deadline.toISOString(), clientId: saved.clientId, updatedAt: saved.updatedAt.toISOString(), ...fields,
        } as never, admin)
    }

    it("refuses a stopped one repeating differently, and takes its other details", async () => {
        row("jan", "2027-01-20", { status: "PENDING", repeatStoppedAt: at("2027-01-02") })
        await expect(edit("jan", { recurrence: "WEEKLY" })).rejects.toThrow("REPEAT_STOPPED")
        await edit("jan", { title: "VAT return, late", deadline: at("2027-01-22").toISOString() })
        expect(state.rows[0]).toMatchObject({ title: "VAT return, late", repeatStoppedAt: at("2027-01-02") })
        expect(readFileSync("app/api/obligations/[id]/details/route.ts", "utf8")).toContain('case "REPEAT_STOPPED"')
    })

    it("keeps a date picked for the next one while it's still after the deadline, and logs it going", async () => {
        row("jan", "2027-01-20", { status: "PENDING", nextDeadline: at("2027-02-25"), repeatBase: at("2027-02-20"), repeatDay: 20 })
        await edit("jan", { deadline: at("2027-01-28").toISOString() })
        expect(state.rows[0]).toMatchObject({ nextDeadline: at("2027-02-25"), repeatBase: at("2027-02-20"), repeatDay: 20 })
        expect(state.logged.at(-1)!.details.changes).not.toHaveProperty("nextDeadline")
        await edit("jan", { recurrence: "WEEKLY" })
        expect(state.rows[0]).toMatchObject({ nextDeadline: null, repeatBase: null, repeatDay: null })
        expect(state.logged.at(-1)!.details.changes.nextDeadline).toEqual({ from: at("2027-02-25").toISOString(), to: null })
    })
})

describe("the migration", () => {
    it("only adds empty columns", () => {
        const statements = readFileSync("prisma/migrations/20270429000000_obligation_renewals/migration.sql", "utf8")
            .split("\n").filter(line => line && !line.startsWith("--"))
        expect(statements).toHaveLength(4)
        for (const line of statements) expect(line).toMatch(/^ALTER TABLE "Obligation" ADD COLUMN "\w+" (TIMESTAMP\(3\)|INTEGER);$/)
    })
})
