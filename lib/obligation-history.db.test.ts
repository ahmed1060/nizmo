import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import { withGrants } from "./permissions/test-actors"

/**
 * An obligation's history (LATER_CHANGES_PLAN.md §7.33, 33d-2), against a real
 * Postgres built from the migrations, with made-up people: the lines its
 * changes write, read back in sentences with whoever did them, the people
 * they name, its creation first, a revert once, and for whoever may read its
 * comments only.
 *
 * Was: Comments on an obligation (LATER_CHANGES_PLAN.md §7.33, 33d-1; DESIGN.md,
 * An obligation's comments and history), against a real Postgres built from
 * the migrations, with made-up people: whoever may open it comments and reads
 * them; its people and whoever assigned it are told, never the writer; only
 * the writer deletes one; the words are 1 to 1000 characters; they go with
 * the obligation, and stay, with the name, when the writer goes.
 *
 * Needs a Postgres it may create databases on: set ROLES_TEST_DATABASE_URL to
 * its maintenance database. Skipped without it (CI has no database).
 */

const ADMIN_URL = process.env.ROLES_TEST_DATABASE_URL
const MIGRATIONS = readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort((a, b) => (a === "0_init" ? -1 : b === "0_init" ? 1 : a.localeCompare(b)))
const sql = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")

// Amal is the company's Admin; Ehab, Eman, Eyad and Ezra are employees; Xena is another company's Admin.
const PEOPLE = `
INSERT INTO "Company"(id, name, "updatedAt", timezone) VALUES ('c1', 'One', now(), 'Africa/Cairo'), ('c2', 'Two', now(), 'Africa/Cairo');
INSERT INTO "User"(id, email, password, "firstName", "lastName", role, "lastDayOffResetYear", username, "companyId") VALUES
 ('a1', 'a1@x', 'p', 'Amal', 'One', 'ADMIN', 2026, 'a1', 'c1'),
 ('e1', 'e1@x', 'p', 'Ehab', 'One', 'EMPLOYEE', 2026, 'e1', 'c1'),
 ('e2', 'e2@x', 'p', 'Eman', 'One', 'EMPLOYEE', 2026, 'e2', 'c1'),
 ('e3', 'e3@x', 'p', 'Eyad', 'One', 'EMPLOYEE', 2026, 'e3', 'c1'),
 ('e9', 'e9@x', 'p', 'Ezra', 'Gone', 'EMPLOYEE', 2026, 'e9', 'c1'),
 ('x1', 'x1@x', 'p', 'Xena', 'Two', 'ADMIN', 2026, 'x1', 'c2');
`

const as = (id: string, role: string, companyId = "c1") => ({ user: withGrants({ id, role, companyId, name: `${role} ${id}` }) })
const AMAL = as("a1", "ADMIN")
const EHAB = as("e1", "EMPLOYEE")
const EMAN = as("e2", "EMPLOYEE")
const EYAD = as("e3", "EMPLOYEE")
const XENA = as("x1", "ADMIN", "c2")
const SAMI = { user: withGrants({ id: "s1", role: "SUPER_ADMIN", companyId: null, name: "Sami Root" }) }
const SARA = { user: withGrants({ id: "s2", role: "SUPER_ADMIN", companyId: null, name: "Sara Root" }) }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)

describe.skipIf(!ADMIN_URL)("an obligation's history, in Postgres", () => {
    const dbName = `obligation_history_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("@/lib/prisma").prisma
    let History: typeof import("@/lib/services/obligation-comment.service").ObligationHistoryService
    let Obligations: typeof import("@/lib/services/obligation.service").ObligationService

    // Amal assigned it; Ehab and Eman are on it; Eyad isn't.
    const put = async (id: string, status = "IN_PROGRESS") => {
        await db.query(`DELETE FROM "Notification" WHERE "relatedId" = $1`, [id])
        await db.query(`DELETE FROM "Obligation" WHERE id = $1`, [id])
        await db.query(
            `INSERT INTO "Obligation"(id, title, description, recurrence, deadline, status, "companyId", "createdById", difficulty, "updatedAt") VALUES ($1, $1, 'Made up', 'ONE_TIME', $2, $3, 'c1', 'a1', 0, now() - interval '1 day')`,
            [id, inDays(3), status])
        for (const p of ["e1", "e2"]) await db.query(`INSERT INTO "_ObligationAssignees"("A", "B") VALUES ($1, $2)`, [id, p])
    }
    const told = async (id: string) => (await db.query(
        `SELECT "userId", "messageKey", "messageParams" AS params FROM "Notification" WHERE "relatedId" = $1 ORDER BY "userId"`, [id])).rows
    const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }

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
        // Ehab's name in Arabic, once its columns are there.
        await db.query(`UPDATE "User" SET "firstNameAr" = 'إيهاب', "lastNameAr" = 'واحد' WHERE id = 'e1'`)
        // Two made-up Super Admins.
        await db.query(`INSERT INTO "SuperAdmin"(id, email, password, "firstName", "lastName", "updatedAt", username) VALUES ('s1', 's1@x', 'p', 'Sami', 'Root', now(), 's1'), ('s2', 's2@x', 'p', 'Sara', 'Root', now(), 's2')`)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("@/lib/prisma")).prisma
        History = (await import("@/lib/services/obligation-comment.service")).ObligationHistoryService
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

    const log = (id: string, action: string, details: unknown, who: { userId?: string; superAdminId?: string } = { userId: "a1" }) => db.query(
        `INSERT INTO "AuditLog"(id, action, "entityType", "entityId", "userId", "superAdminId", details, "createdAt") VALUES (gen_random_uuid(), $1, 'OBLIGATION', $2, $3, $4, $5, now() + (random() * interval '1 second'))`,
        [action, id, who.userId ?? null, who.superAdminId ?? null, JSON.stringify(details)])
    const kinds = (h: { entries: { sentences: { kind: string }[] }[] }) => h.entries.map(e => e.sentences.map(s => s.kind).join("+"))

    it("starts with its creation, by whoever assigned it, in both languages", async () => {
        await put("born")
        const h = await History.list("born", EHAB as never)
        expect(h.entries).toHaveLength(1)
        expect(h.entries[0]).toMatchObject({ id: "created", who: { en: "Amal One" }, sentences: [{ kind: "created" }] })
    })

    it("reads opening it and handing it in, written by the service, under its person", async () => {
        await put("worked", "PENDING")
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = 'worked'`)
        expect(await Obligations.opened("worked", EHAB as never)).toBe(true)
        const h = await History.list("worked", AMAL as never)
        expect(kinds(h)).toEqual(["created", "opened"])
        expect(h.entries[1].who).toEqual({ en: "Ehab One", ar: "إيهاب واحد" })
    })

    it("names the people a line names, and someone deleted as such", async () => {
        await put("people")
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = 'people'`)
        await log("people", "UPDATE_OBLIGATION", { assigneesAdded: ["e1"], assigneesRemoved: ["gone-id"] })
        const h = await History.list("people", AMAL as never)
        expect(h.entries[1].sentences).toEqual([{ kind: "peopleAdded", ids: ["e1"] }, { kind: "peopleRemoved", ids: ["gone-id"] }])
        expect(h.people).toEqual({ e1: { en: "Ehab One", ar: "إيهاب واحد" } })
    })

    it("reads a revert once, by the Super Admin, and an older line as Changed", async () => {
        await put("reverted")
        await db.query(`DELETE FROM "AuditLog" WHERE "entityId" = 'reverted'`)
        await log("reverted", "REVERT_OBLIGATION", { oldStatus: "APPROVED", newStatus: "IN_PROGRESS", pointsDeducted: 0 }, { superAdminId: "s1" })
        await log("reverted", "REVERT_OBLIGATION", {}, { superAdminId: "s1" })
        await log("reverted", "UPDATE_OBLIGATION", { status: "APPROVED" })
        await log("reverted", "UPDATE_OBLIGATION", {})
        await log("reverted", "RATE_OBLIGATION", { rating: 5 })
        const h = await History.list("reverted", AMAL as never)
        expect(kinds(h).sort()).toEqual(["changed", "created", "returned"])
        expect(h.entries.find(e => e.sentences[0].kind === "returned")!.who).toEqual({ en: "Sami Root", ar: null })
    })

    it("is for whoever may read its comments only", async () => {
        await put("private")
        const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message } }
        expect(await refusal(History.list("private", EYAD as never))).toBe("ACCESS_DENIED")
        expect(await refusal(History.list("private", XENA as never))).toBe("ACCESS_DENIED")
        expect(await refusal(History.list("nowhere", AMAL as never))).toBe("OBLIGATION_NOT_FOUND")
    })
})
