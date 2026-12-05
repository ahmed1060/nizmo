import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"

/**
 * An obligation's reminder (LATER_CHANGES_PLAN.md §7.34, 34c; DESIGN.md, An
 * obligation's reminder), against a real Postgres built from the migrations,
 * with made-up people: its people are told once, up to a day before it's due,
 * while it's Pending or In progress, by the overnight run; the date that
 * counts is its extension once it has one, as its company's calendar reads it.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1');
`

// The run's time: 4 Dec, 03:00 UTC (05:00 in Cairo).
const NOW = new Date("2026-12-04T03:00:00.000Z")
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000)

describe.skipIf(!ADMIN_URL)("an obligation's reminder, in Postgres", () => {
    const dbName = `obligation_reminder_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    const put = async (id: string, deadline: Date, { status = "IN_PROGRESS", extendedTo = null as Date | null, people = ["e1", "e2"] } = {}) => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, "extendedTo", status, "companyId", "createdById", difficulty, "updatedAt")
             VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, $4, 'c1', 'a1', 0, now())`,
            [id, deadline, extendedTo, status])
        for (const p of people) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const told = async (id: string) => (await db.query(
        `SELECT "userId", type, "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
    const reminded = async (id: string) => (await db.query(`SELECT "remindedAt" FROM "Obligation" WHERE id = $1`, [id])).rows[0].remindedAt
    const clear = async () => {
        await db.query(`DELETE FROM "Notification"`)
        await db.query(`DELETE FROM "Obligation"`)
    }

    beforeAll(async () => {
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`CREATE DATABASE ${dbName}`)
        await a.end()
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of MIGRATIONS) {
            await db.query(sql(m))
            if (m === "20260920000000_team_leader") await db.query(PEOPLE)
        }
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        Obligations = (await import("@/lib/services/obligation.service")).ObligationService
    }, 180_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const a = new Client({ connectionString: ADMIN_URL })
        await a.connect()
        await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
        await a.end()
    })

    it("tells each of its people, once it's due within a day: its title and the day, and marks it reminded", async () => {
        await clear()
        // 4 Dec 20:00 UTC, 22:00 in Cairo.
        await put("soon", hours(17))
        expect(await Obligations.remindDue(NOW)).toBe(1)
        const notes = await told("soon")
        expect(notes.map(n => `${n.userId} ${n.type} ${n.messageKey}`)).toEqual(["e1 OBLIGATION_DUE notice_obligation_due", "e2 OBLIGATION_DUE notice_obligation_due"])
        expect(notes[0].params).toEqual({ title: "soon", date: { date: "2026-12-04T00:00:00.000Z" } })
        expect(new Date(await reminded("soon")).getTime()).toBe(NOW.getTime())
    })

    it("reads the day as its company's calendar does", async () => {
        await clear()
        // 4 Dec 23:30 UTC is 5 Dec 01:30 in Cairo.
        await put("late-night", hours(20.5))
        await Obligations.remindDue(NOW)
        expect((await told("late-night"))[0].params.date).toEqual({ date: "2026-12-05T00:00:00.000Z" })
    })

    it("is up to a day before: not once it's due, nor further ahead than a day", async () => {
        await clear()
        await put("edge", hours(24))
        await put("past", hours(-1))
        await put("now", hours(0))
        await put("later", hours(24.1))
        expect(await Obligations.remindDue(NOW)).toBe(1)
        expect(await told("edge")).toHaveLength(2)
        for (const id of ["past", "now", "later"]) {
            expect(await told(id), id).toEqual([])
            expect(await reminded(id), id).toBeNull()
        }
    })

    it("goes by the date that counts: its extension once it has one", async () => {
        await clear()
        // Its deadline passed, extended to within the day.
        await put("extended-soon", hours(-48), { extendedTo: hours(10) })
        // Its deadline within the day, extended past it.
        await put("extended-away", hours(10), { extendedTo: hours(72) })
        expect(await Obligations.remindDue(NOW)).toBe(1)
        expect(await told("extended-soon")).toHaveLength(2)
        // The day it's now due: its extension's, 4 Dec, not its deadline's, 2 Dec.
        expect((await told("extended-soon"))[0].params.date).toEqual({ date: "2026-12-04T00:00:00.000Z" })
        expect(await told("extended-away")).toEqual([])
    })

    it("is only while it's Pending or In progress", async () => {
        await clear()
        await put("pending", hours(5), { status: "PENDING" })
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED"]) await put(status, hours(5), { status })
        expect(await Obligations.remindDue(NOW)).toBe(1)
        expect(await told("pending")).toHaveLength(2)
        for (const status of ["PENDING_CONFIRMATION", "APPROVED", "AWAITING_RATING", "COMPLETED", "REJECTED"]) expect(await told(status), status).toEqual([])
    })

    // Codex's first review on PR 482: one reassigned, or extended away, while
    // the run is on its way to it reminds its people as they now are.
    it("reads it again under its lock: reassigned or extended meanwhile, as it now is", async () => {
        await clear()
        await put("reassigned", hours(12), { people: ["e1"] })
        await put("extended-meanwhile", hours(12), { people: ["e1"] })
        await put("moved-back", hours(12), { people: ["e1"] })
        // Held as editing it holds it, while the run reads what's due.
        const url = new URL(ADMIN_URL!)
        url.pathname = `/${dbName}`
        const held = new Client({ connectionString: url.toString() })
        await held.connect()
        try {
            await held.query("BEGIN")
            await held.query(`SELECT id FROM "Obligation" WHERE id IN ('reassigned', 'extended-meanwhile', 'moved-back') FOR UPDATE`)
            const running = Obligations.remindDue(NOW)
            // The run has read what's due, and now waits for the lock.
            await new Promise(resolve => setTimeout(resolve, 500))
            await held.query(`DELETE FROM "_ObligationAssignees" WHERE "A" = 'reassigned'`)
            await held.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ('reassigned', 'e2')`)
            await held.query(`UPDATE "Obligation" SET "extendedTo" = $1 WHERE id = 'extended-meanwhile'`, [hours(72)])
            // Its deadline set earlier, now passed.
            await held.query(`UPDATE "Obligation" SET deadline = $1 WHERE id = 'moved-back'`, [hours(-1)])
            await held.query("COMMIT")
            expect(await running).toBe(1)
        } finally {
            await held.end()
        }
        expect((await told("reassigned")).map(n => n.userId)).toEqual(["e2"])
        expect(await told("extended-meanwhile")).toEqual([])
        expect(await reminded("extended-meanwhile")).toBeNull()
        expect(await told("moved-back")).toEqual([])
    })

    it("is once: a later run, or two at once, tells its people no more", async () => {
        await clear()
        await put("once", hours(12))
        await put("twice-at-once", hours(12))
        const [first, second] = await Promise.all([Obligations.remindDue(NOW), Obligations.remindDue(NOW)])
        expect(first + second).toBe(2)
        expect(await Obligations.remindDue(hours(6))).toBe(0)
        expect(await told("once")).toHaveLength(2)
        expect(await told("twice-at-once")).toHaveLength(2)
    })
})
